# The live-test lock (.scratch IMPLEMENTER.md, "Running the real app"): the folder %TEMP%\wren-live.lock, so only
# one builder runs the real app at a time. Dot-source this file, then call Enter-LiveLock before stopping the
# installed Wren, and remove the folder in a finally block.
#
# Taking the lock is one atomic step: cmd's mkdir (Windows' CreateDirectory) fails when the folder is already
# there, so two builders can never both take it. A Test-Path check before creating it, or PowerShell's New-Item
# (which itself checks, then creates), leaves a gap in which both can.

function Enter-LiveLock {
    param(
        [Parameter(Mandatory)] [string]$Lock,
        # Told each time the lock is found taken (default: written to the output).
        [scriptblock]$OnWait = { 'waiting for another builder''s live lock' }
    )
    while ($true) {
        cmd /c "mkdir `"$Lock`" 2>nul"
        if ($LASTEXITCODE -eq 0) { return }
        if (-not (Test-Path $Lock)) { throw "could not create the live lock $Lock" }
        & $OnWait
        Start-Sleep -Seconds 5
    }
}
