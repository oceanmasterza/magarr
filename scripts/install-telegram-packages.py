"""Install pinned pure-Python packages without running package build scripts."""
import hashlib
import json
import pathlib
import sys
import tarfile
import zipfile

pin = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8-sig'))
cache, root = map(pathlib.Path, sys.argv[2:4])
destination = root / 'Lib' / 'site-packages'
destination.mkdir(parents=True, exist_ok=True)

def save(name, data):
    parts = pathlib.PurePosixPath(name)
    if parts.is_absolute() or any(part == '..' or ':' in part or '\\' in part for part in parts.parts):
        raise ValueError('Unsafe package path')
    if name.endswith('.pth') or any(part.endswith('.data') for part in parts.parts):
        raise ValueError('Unsupported package layout')
    target = destination.joinpath(*parts.parts)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('xb') as output:
        output.write(data)

for package in pin['packages']:
    archive = cache / package['filename']
    if hashlib.sha256(archive.read_bytes()).hexdigest() != package['sha256']:
        raise ValueError('Dependency checksum mismatch')
    if package['type'] == 'bdist_wheel':
        with zipfile.ZipFile(archive) as source:
            for member in source.infolist():
                if member.is_dir():
                    continue
                if member.file_size > 32 * 1024 * 1024 or (member.external_attr >> 16) & 0o170000 == 0o120000:
                    raise ValueError('Unsafe package entry')
                save(member.filename, source.read(member))
    elif package['name'] == 'pyaes' and package['type'] == 'sdist':
        prefix = 'pyaes-' + package['version'] + '/'
        with tarfile.open(archive, 'r:gz') as source:
            for member in source.getmembers():
                if not member.name.startswith(prefix) and member.name != prefix.rstrip('/'):
                    raise ValueError('Unexpected source layout')
                name = member.name[len(prefix):]
                if member.isdir():
                    continue
                if not member.isfile() or member.size > 32 * 1024 * 1024:
                    raise ValueError('Unsafe source entry')
                if name.startswith('pyaes/') and name.endswith('.py'):
                    save(name, source.extractfile(member).read())
                elif name in ('LICENSE', 'LICENSE.txt'):
                    save('pyaes/' + name, source.extractfile(member).read())
    else:
        raise ValueError('Unsupported package type')
