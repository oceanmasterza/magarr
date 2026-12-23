<?php
declare(strict_types=1);
ini_set('display_errors', '0');

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, HEAD, OPTIONS');
header('Cache-Control: public, max-age=60');

function magarr_respond(int $status, array $body, string $store = ''): void {
    if ($store !== '') header('X-Magarr-Catalogue-Store: ' . $store);
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function magarr_display(string $value): string {
    $collapsed = preg_replace('/\s+/u', ' ', $value);
    if (!is_string($collapsed)) $collapsed = trim($value);
    $collapsed = trim($collapsed);
    if (function_exists('mb_substr')) return mb_substr($collapsed, 0, 200, 'UTF-8');
    return substr($collapsed, 0, 200);
}

function magarr_fold(string $value): string {
    $value = magarr_display($value);
    if (function_exists('mb_strtolower')) return mb_strtolower($value, 'UTF-8');
    return strtolower($value);
}

function magarr_aliases($json): array {
    $aliases = is_string($json) ? json_decode($json, true) : null;
    return is_array($aliases) ? array_values(array_filter($aliases, 'is_string')) : [];
}

function magarr_item(array $row): array {
    $publisher = $row['publisher'] ?? null;
    if (!is_string($publisher) || $publisher === '') $publisher = null;
    return [
        'id' => (string) ($row['id'] ?? ''),
        'title' => (string) ($row['title'] ?? ''),
        'publisher' => $publisher,
        'source' => 'mainstream',
        'aliases' => magarr_aliases($row['aliases_json'] ?? null),
    ];
}

function magarr_env_config(): ?array {
    $host = getenv('MAGARR_MYSQL_HOST');
    $database = getenv('MAGARR_MYSQL_DATABASE');
    $user = getenv('MAGARR_MYSQL_USER');
    $password = getenv('MAGARR_MYSQL_PASSWORD');
    if (!is_string($host) || trim($host) === '' || !is_string($database) || trim($database) === '' || !is_string($user) || trim($user) === '' || !is_string($password) || $password === '') return null;
    $port = getenv('MAGARR_MYSQL_PORT');
    $port = is_string($port) && ctype_digit($port) ? (int) $port : 3306;
    if ($port < 1 || $port > 65535) $port = 3306;
    return ['host' => trim($host), 'database' => trim($database), 'user' => trim($user), 'password' => $password, 'port' => $port];
}

function magarr_file_config(string $path): ?array {
    if (!is_file($path)) return null;
    try {
        $config = require $path;
    } catch (Throwable $e) {
        return null;
    }
    if (!is_array($config)) return null;
    foreach (['host', 'database', 'user', 'password'] as $key) {
        if (!isset($config[$key]) || !is_string($config[$key]) || trim($config[$key]) === '') return null;
    }
    if (preg_match('/[\r\n;]/', $config['host'] . $config['database'])) return null;
    $port = isset($config['port']) ? (int) $config['port'] : 3306;
    if ($port < 1 || $port > 65535) $port = 3306;
    return ['host' => trim($config['host']), 'database' => trim($config['database']), 'user' => trim($config['user']), 'password' => $config['password'], 'port' => $port];
}

function magarr_mysql_config(): ?array {
    $fromEnv = magarr_env_config();
    if ($fromEnv) return $fromEnv;
    $roots = [dirname(__DIR__, 4), dirname(__DIR__, 3)];
    foreach ($roots as $root) {
        $config = magarr_file_config($root . DIRECTORY_SEPARATOR . 'magarr-private' . DIRECTORY_SEPARATOR . 'catalogue-db.php');
        if ($config) return $config;
    }
    return null;
}

function magarr_sqlite(string $path): PDO {
    $pdo = new PDO('sqlite:' . $path, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    try { $pdo->exec('PRAGMA query_only = ON'); } catch (Throwable $e) { /* read anyway */ }
    return $pdo;
}

function magarr_mysql(array $config): PDO {
    $dsn = 'mysql:host=' . $config['host'] . ';port=' . $config['port'] . ';dbname=' . $config['database'] . ';charset=utf8mb4';
    return new PDO($dsn, $config['user'], $config['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
}

function magarr_open(): array {
    $mysql = magarr_mysql_config();
    if ($mysql) {
        if (!extension_loaded('pdo_mysql')) throw new RuntimeException('catalogue_database_unavailable');
        return ['store' => 'mysql', 'pdo' => magarr_mysql($mysql)];
    }
    $sqlite = __DIR__ . DIRECTORY_SEPARATOR . 'mainstream.sqlite';
    $sqliteDriver = extension_loaded('pdo_sqlite') || (class_exists('PDO') && in_array('sqlite', PDO::getAvailableDrivers(), true));
    if (is_file($sqlite) && $sqliteDriver) {
        try {
            return ['store' => 'sqlite', 'pdo' => magarr_sqlite($sqlite)];
        } catch (Throwable $e) {
            // The generated record list below can still answer title search.
        }
    }
    $records = __DIR__ . DIRECTORY_SEPARATOR . 'records.php';
    if (is_file($records)) {
        $rows = require $records;
        if (is_array($rows)) return ['store' => 'records', 'rows' => $rows];
    }
    throw new RuntimeException('catalogue_database_unavailable');
}

function magarr_sql_search(PDO $pdo, string $folded): array {
    $count = $pdo->prepare('SELECT COUNT(*) FROM publications WHERE INSTR(title_search, :q) > 0');
    $count->execute(['q' => $folded]);
    $total = (int) $count->fetchColumn();
    // Exact titles first, then titles that start with the query, then the rest.
    $select = $pdo->prepare('SELECT id, title, publisher, aliases_json FROM publications WHERE INSTR(title_search, :q) > 0 ORDER BY CASE WHEN title_search = :exact OR INSTR(title_search, :line) = 1 THEN 0 WHEN INSTR(title_search, :prefix) = 1 THEN 1 ELSE 2 END, title, id LIMIT 200');
    $select->execute(['q' => $folded, 'exact' => $folded, 'line' => $folded . "\n", 'prefix' => $folded]);
    $items = [];
    while ($row = $select->fetch()) {
        if (is_array($row)) $items[] = magarr_item($row);
    }
    return ['total' => $total, 'items' => $items];
}

function magarr_rank(array $row, string $folded): int {
    $search = (string) ($row['title_search'] ?? '');
    if ($search === $folded || strpos($search, $folded . "\n") === 0) return 0;
    return strpos($search, $folded) === 0 ? 1 : 2;
}

function magarr_record_search(array $rows, string $folded): array {
    $hits = [];
    foreach ($rows as $row) {
        if (!is_array($row)) continue;
        $haystack = isset($row['title_search']) && is_string($row['title_search']) ? $row['title_search'] : '';
        $found = function_exists('mb_strpos') ? mb_strpos($haystack, $folded, 0, 'UTF-8') : strpos($haystack, $folded);
        if ($found === false) continue;
        $hits[] = $row;
    }
    usort($hits, static function ($left, $right) use ($folded) {
        $rank = magarr_rank($left, $folded) - magarr_rank($right, $folded);
        if ($rank !== 0) return $rank;
        $title = strcmp((string) ($left['title'] ?? ''), (string) ($right['title'] ?? ''));
        if ($title !== 0) return $title;
        return strcmp((string) ($left['id'] ?? ''), (string) ($right['id'] ?? ''));
    });
    $items = [];
    foreach (array_slice($hits, 0, 200) as $row) $items[] = magarr_item($row);
    return ['total' => count($hits), 'items' => $items];
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}
if ($method !== 'GET' && $method !== 'HEAD') {
    magarr_respond(405, ['query' => '', 'total' => 0, 'items' => []]);
}

$incoming = $_GET['q'] ?? '';
if (!is_string($incoming)) $incoming = '';
$raw = magarr_display($incoming);
$folded = magarr_fold($raw);
if ($folded === '') magarr_respond(200, ['query' => $raw, 'total' => 0, 'items' => []]);

try {
    $opened = magarr_open();
    $result = $opened['store'] === 'records'
        ? magarr_record_search($opened['rows'], $folded)
        : magarr_sql_search($opened['pdo'], $folded);
    magarr_respond(200, ['query' => $raw, 'total' => $result['total'], 'items' => $result['items']], $opened['store']);
} catch (Throwable $e) {
    magarr_respond(503, ['query' => $raw, 'total' => 0, 'items' => []]);
}
