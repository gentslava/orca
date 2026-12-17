import {
  NodeFileReadTooLargeError,
  NodeFileNotRegularError
} from '../../../../shared/file-content/node-bounded-file-reader'
export function isDeterministicMetadataReadMiss(error: unknown, retryDenied = false): boolean {
  if (error instanceof NodeFileReadTooLargeError || error instanceof NodeFileNotRegularError) {
    return true
  }
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  // Permission errors persist until file mode changes (which invalidates statFingerprint).
  const denied = code === 'EACCES' || code === 'EPERM'
  return code === 'ENOENT' || code === 'ENOTDIR' || (!retryDenied && denied)
}
