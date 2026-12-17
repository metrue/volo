// Loaded by bin/volo before the CLI, in syntax any Node runs.
if (parseInt(process.version.slice(1)) < 22) {
  console.error('volo needs Node 22 or later; this is Node ' + process.version + ' (' + process.execPath + ').')
  process.exit(1)
}
