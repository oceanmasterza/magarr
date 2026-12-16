#!/usr/bin/env bash
# Install or upgrade Magarr from the Linux x64 tarball and start one systemd service.
# Same shape as Sonarr's distribution/debian/install.sh: root, /opt, /var/lib, one unit.
# There is no AppImage and no Magarr apt repository.
set -euo pipefail

app="magarr"
app_port="8786"
installdir="/opt"
bindir="${installdir}/${app}"
datadir="/var/lib/${app}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root." >&2
  exit 1
fi

here="$(readlink -f -- "$0")"
if [[ "$installdir" == "$(dirname -- "$here")" || "$bindir" == "$(dirname -- "$here")" ]]; then
  echo "Run this script from outside ${bindir}." >&2
  exit 1
fi

show_help() {
  cat <<EOF
Usage: install.sh -u --user USER --group GROUP --from TARBALL

Installs Magarr into ${bindir} and keeps configuration in ${datadir}.
An upgrade stops the magarr service, replaces the application, and starts it again.
Files already in ${datadir} are kept.

  --from TARBALL   Linux archive built by scripts/package-linux-tarball.sh
  --user USER      Service account. Created if missing. Default: magarr
  --group GROUP    Service group. Created if missing. Default: media
  -u               Unattended. Requires --user and --group.
  -h, --help       Show this help.

Sonarr downloads its archive from services.sonarr.tv. Magarr has no equivalent
update service, so --from is required.
EOF
}

arg_user=""
arg_group=""
arg_from=""
arg_unattended=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --user=*) arg_user="${1#*=}"; shift ;;
    --user)
      [[ -n "${2:-}" && "$2" != -* ]] || { echo "Error: --user requires a value." >&2; exit 1; }
      arg_user="$2"; shift 2 ;;
    --group=*) arg_group="${1#*=}"; shift ;;
    --group)
      [[ -n "${2:-}" && "$2" != -* ]] || { echo "Error: --group requires a value." >&2; exit 1; }
      arg_group="$2"; shift 2 ;;
    --from=*) arg_from="${1#*=}"; shift ;;
    --from)
      [[ -n "${2:-}" && "$2" != -* ]] || { echo "Error: --from requires a tarball." >&2; exit 1; }
      arg_from="$2"; shift 2 ;;
    -u) arg_unattended=true; shift ;;
    -h|--help) show_help; exit 0 ;;
    *) echo "Unknown option: $1" >&2; show_help >&2; exit 1 ;;
  esac
done

if $arg_unattended && [[ -z "$arg_user" || -z "$arg_group" ]]; then
  echo "Error: --user and --group are required when using -u." >&2
  exit 1
fi
if [[ -z "$arg_from" || ! -f "$arg_from" ]]; then
  echo "Error: --from must be an existing Magarr Linux tarball." >&2
  exit 1
fi

app_uid="${arg_user:-$app}"
app_guid="${arg_group:-media}"
app_uid="${app_uid// /}"
app_guid="${app_guid// /}"

echo "This will install Magarr to ${bindir} and use ${datadir} for configuration and the library."
echo "Magarr will run as user ${app_uid} and group ${app_guid}."
if ! $arg_unattended; then
  read -n 1 -r -s -p $'Press enter to continue or ctrl+c to exit...\n' < /dev/tty
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl wget rsync python3 poppler-utils xz-utils
if ! ldconfig -p 2>/dev/null | grep -q 'libicuuc\.so'; then
  apt-get install -y libicu74 || apt-get install -y libicu70 || apt-get install -y libicu72
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
tar -xzf "$arg_from" -C "$work"
payload="$(find "$work" -maxdepth 2 -type f -name package.json -printf '%h\n' -quit)"
[[ -n "$payload" && -f "$payload/scripts/install-linux.sh" ]] || { echo "Tarball is not a Magarr archive." >&2; exit 1; }
find "$payload/scripts" "$payload/distribution/linux" -type f \( -name '*.sh' -o -name '*.service' \) -exec sed -i 's/\r$//' {} +

if ! command -v node >/dev/null 2>&1 || ! node -e 'const [m,n]=process.versions.node.split(".").map(Number); process.exit(+(m<24||(m===24&&n<14)))'; then
  bash "$payload/scripts/install-linux-node.sh"
fi

if ! getent group "$app_guid" >/dev/null; then
  groupadd "$app_guid"
fi
if ! getent passwd "$app_uid" >/dev/null; then
  adduser --system --ingroup "$app_guid" --home "$datadir" --shell /usr/sbin/nologin "$app_uid"
fi
if ! id -nG "$app_uid" | tr ' ' '\n' | grep -qx "$app_guid"; then
  usermod -a -G "$app_guid" "$app_uid"
fi
usermod -d "$datadir" "$app_uid"

if systemctl is-active --quiet magarr.service; then
  systemctl disable --now magarr.service
  echo "Stopped and disabled existing magarr"
fi

mkdir -p "$datadir"
bash "$payload/scripts/install-linux.sh" \
  --from "$payload" \
  --prefix "$bindir" \
  --data "$datadir" \
  --port "$app_port" \
  --bind 127.0.0.1 \
  --with-dotnet

chown -R "$app_uid:$app_guid" "$datadir"
chown -R "$app_uid:$app_guid" "$bindir/runtime"
chmod 775 "$datadir"

node_bin="$(command -v node)"
pdfinfo_bin="$(command -v pdfinfo)"
cat > /etc/systemd/system/magarr.service <<EOF
[Unit]
Description=Magarr Daemon
Documentation=https://magarr.media/
After=syslog.target network.target

[Service]
User=${app_uid}
Group=${app_guid}
UMask=0002
Type=simple
WorkingDirectory=${bindir}
Environment=NODE_ENV=production
Environment=MAGARR_PDFINFO=${pdfinfo_bin}
ExecStart=${node_bin} ${bindir}/scripts/start-server.mjs
BindPaths=${datadir}/runtime:${bindir}/runtime
TimeoutStopSec=20
KillMode=process
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF

systemctl reset-failed magarr.service >/dev/null 2>&1 || true
systemctl daemon-reload
systemctl enable --now magarr.service
ready=0
for _ in $(seq 1 90); do
  if curl -fsS -o /dev/null "http://127.0.0.1:${app_port}/"; then
    ready=1
    break
  fi
  if [[ "$(systemctl is-active magarr.service || true)" == "failed" ]]; then
    break
  fi
  sleep 1
done
if [[ "$ready" -eq 1 ]]; then
  echo "Install complete"
  echo "Browse to http://127.0.0.1:${app_port}"
  echo "MAGARR_INSTALL_OK prefix=${bindir} data=${datadir}"
else
  echo "Magarr failed to start" >&2
  journalctl -u magarr.service -n 40 --no-pager >&2 || true
  exit 1
fi
