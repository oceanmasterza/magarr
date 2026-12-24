// Why an import stopped, as the diagnostic code kept on its job.
const byRefusal={
  library_disk_full:'library-disk-full',library_not_writable:'library-not-writable',library_unavailable:'library-unavailable',library_path_too_long:'library-path-too-long',
  destination_conflict:'destination-conflict',destination_not_separate:'destination-conflict',
  source_locked:'source-locked',file_not_found:'source-missing',file_unreadable:'source-missing',source_changed_during_copy:'source-changed',
  file_empty:'document-unreadable',not_a_pdf:'document-unreadable',pdf_unreadable:'document-unreadable',pdf_password_protected:'document-unreadable',
  archive_unreadable:'document-unreadable',wrong_file_type:'document-unreadable',epub_protected:'document-unreadable'
};
export function importFailureCode(error){
  if(error?.message==='insufficient-library-space')return 'insufficient-library-space';
  return typeof error?.code==='string'&&Object.hasOwn(byRefusal,error.code)?byRefusal[error.code]:null;
}
