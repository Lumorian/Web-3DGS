$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-17.0.20.8-hotspot'
$sdk = 'C:\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat'
Write-Host "JAVA_HOME=$env:JAVA_HOME"
# Pipe many 'y' lines to accept all license prompts automatically
1..300 | ForEach-Object { 'y' } | & $sdk --sdk_root='C:\Android\Sdk' --install 'platform-tools' 'build-tools;35.0.0' 'build-tools;36.0.0' 'platforms;android-36'
$rc = $LASTEXITCODE
Write-Host "SDK_INSTALL_DONE rc=$rc"
exit $rc
