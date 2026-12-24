// Why a settings document was refused, as a code the page can explain (web/settings-errors.js).
// A message that is not listed is passed through unchanged.
const codes={
 'Invalid application port':'invalid_port',
 'Invalid bind address':'invalid_bind_address',
 'Invalid URL base':'invalid_url_base',
 'Invalid instance name':'invalid_instance_name',
 'Invalid log level':'invalid_log_level',
 'Invalid log retention':'invalid_log_retention',
 'Invalid backup interval':'invalid_backup_interval',
 'Invalid backup retention':'invalid_backup_retention',
 'Invalid backup folder':'invalid_backup_folder',
 'Backup folder does not exist':'backup_folder_not_found',
 'Backup folder must not hold magazines or downloads':'backup_folder_overlaps_content',
 'Invalid public URL':'invalid_public_url',
 'Public URL must be an HTTPS origin':'invalid_public_url',
 'Invalid trusted proxy addresses':'invalid_trusted_proxies',
 'Invalid allowed hosts':'invalid_allowed_hosts',
 'Invalid allowed host':'invalid_allowed_hosts',
 'Duplicate allowed host':'duplicate_allowed_host',
 'Invalid HTTPS settings':'invalid_https_settings',
 'Invalid HTTPS file path':'invalid_https_file_path',
 'Invalid HTTPS certificate or private key':'invalid_https_certificate',
 'Invalid local settings fields':'invalid_settings_fields',
 'PDF inspector path must be absolute':'invalid_pdf_inspector',
 'Configured PDF inspector does not exist':'pdf_inspector_not_found',
 'Invalid RAR inspector path':'invalid_rar_inspector'
};
// Settings that are read again each time they are used, or handed to the running server on save.
// Every other setting in settings.json is read once, when Magarr starts.
export const liveSettings=Object.freeze(['logLevel','logRetentionDays','backupIntervalDays','backupRetentionDays','backupFolder']);
export const restartNeeded=(before,after,live=liveSettings)=>[...new Set([...Object.keys(before||{}),...Object.keys(after||{})])].some(key=>!live.includes(key)&&JSON.stringify(before?.[key])!==JSON.stringify(after?.[key]));
export const settingsErrorCode=message=>Object.hasOwn(codes,message)?codes[message]:message;
// The newest few copies made before each save are kept; older ones would pile up for ever.
export const keptSettingsCopies=5;
