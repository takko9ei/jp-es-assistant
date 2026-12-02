#!/bin/bash
set -euo pipefail

extension_id=${1-kbjamkkcihacdimbicccmbnjjcdlaihk}
if [[ ! "$extension_id" =~ ^[a-p]{32}$ ]]; then
  echo "Usage: $0 [32-character Chrome extension ID]" >&2
  exit 1
fi

node_path=$(node -p 'process.execPath')
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
host_name=com.jp_es_assistant.codex
install_dir="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
host_dir="$install_dir/$host_name"

umask 077
mkdir -p "$host_dir"
cp "$source_dir/host.cjs" "$source_dir/output-schema.json" "$host_dir/"
launcher="$host_dir/launch.sh"
# Chrome launched from Finder may have a shorter PATH than this shell.
printf '#!/bin/bash\nexport PATH=%q\nexec %q %q\n' "$PATH" "$node_path" "$host_dir/host.cjs" > "$launcher"
chmod 700 "$launcher"

"$node_path" - "$host_name" "$extension_id" "$launcher" > "$install_dir/$host_name.json" <<'NODE'
const [, , name, id, path] = process.argv;
console.log(JSON.stringify({
  name,
  description: "JP ES Assistant Codex bridge",
  path,
  type: "stdio",
  allowed_origins: [`chrome-extension://${id}/`],
}, null, 2));
NODE

echo "Installed $host_name for Chrome extension $extension_id"
