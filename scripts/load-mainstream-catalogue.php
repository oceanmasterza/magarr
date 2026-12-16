<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    fwrite(STDOUT, "{\"mysql\":\"cli-only\"}\n");
    exit(1);
}

function fail(string $code, int $status = 1): void {
    fwrite(STDOUT, json_encode(['mysql' => $code]) . "\n");
    exit($status);
}

if ($argc < 4) fail('usage');
$configPath = $argv[1];
$bundlePath = $argv[2];
$schemaPath = $argv[3];
$raw = file_get_contents($configPath);
if (!is_string($raw)) fail('blocked', 2);
try {
    $config = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    fail('blocked', 2);
}
if (!is_array($config)) fail('blocked', 2);
$missing = [];
foreach (['mysqlHost', 'mysqlDatabase', 'mysqlUser', 'mysqlPassword'] as $key) {
    if (!isset($config[$key]) || !is_string($config[$key]) || trim($config[$key]) === '') $missing[] = $key;
}
if ($missing) {
    fwrite(STDOUT, json_encode(['mysql' => 'blocked', 'missing' => $missing]) . "\n");
    exit(2);
}
if (preg_match('/[\r\n;]/', $config['mysqlHost'] . $config['mysqlDatabase'])) fail('failed');
$port = isset($config['mysqlPort']) ? (int) $config['mysqlPort'] : 3306;
if ($port < 1 || $port > 65535) $port = 3306;

$bundleRaw = file_get_contents($bundlePath);
$schema = file_get_contents($schemaPath);
if (!is_string($bundleRaw) || !is_string($schema)) fail('failed');
try {
    $bundle = json_decode($bundleRaw, true, 512, JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    fail('invalid-bundle');
}
if (!is_array($bundle) || !isset($bundle['publications'], $bundle['editions'], $bundle['issues'])) fail('invalid-bundle');

try {
    $pdo = new PDO(
        'mysql:host=' . trim($config['mysqlHost']) . ';port=' . $port . ';dbname=' . trim($config['mysqlDatabase']) . ';charset=utf8mb4',
        trim($config['mysqlUser']),
        $config['mysqlPassword'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
    );
    foreach (preg_split('/;\R/', $schema) ?: [] as $statement) {
        $statement = trim($statement);
        if ($statement === '' || str_starts_with($statement, '--')) continue;
        $pdo->exec($statement);
    }
    $pdo->beginTransaction();
    $pdo->exec('DELETE FROM issues');
    $pdo->exec('DELETE FROM editions');
    $pdo->exec('DELETE FROM publications');
    $publication = $pdo->prepare('INSERT INTO publications (id, title, title_search, aliases_json, publisher, status, summary, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    foreach ($bundle['publications'] as $row) {
        $publication->execute([$row['id'], $row['title'], $row['title_search'], $row['aliases_json'], $row['publisher'], $row['status'], $row['summary'], 'mainstream']);
    }
    $edition = $pdo->prepare('INSERT INTO editions (id, publication_id, label, language, market, status, issn, issn_l) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    foreach ($bundle['editions'] as $row) {
        $edition->execute([$row['id'], $row['publication_id'], $row['label'], $row['language'], $row['market'], $row['status'], $row['issn'], $row['issn_l']]);
    }
    $issue = $pdo->prepare('INSERT INTO issues (id, publication_id, edition_id, number, volume, cover_date, cover_label, date_precision, kind, status, summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    foreach ($bundle['issues'] as $row) {
        $issue->execute([$row['id'], $row['publication_id'], $row['edition_id'], $row['number'], $row['volume'], $row['cover_date'], $row['cover_label'], $row['date_precision'], $row['kind'], $row['status'], $row['summary']]);
    }
    $pdo->commit();
} catch (Throwable $e) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    fail('failed');
}

fwrite(STDOUT, json_encode([
    'mysql' => 'loaded',
    'publications' => count($bundle['publications']),
    'editions' => count($bundle['editions']),
    'issues' => count($bundle['issues']),
]) . "\n");
