param([System.IO.Stream] $AudioStream)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$engine = $null
$failure = 'recognizer'

try {
    Add-Type -AssemblyName System.Speech
    $culture = [Globalization.CultureInfo]::GetCultureInfo('zh-CN')
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($culture)
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(125)
    $engine.BabbleTimeout = [TimeSpan]::Zero

    $failure = 'microphone'
    if ($AudioStream) {
        $engine.SetInputToWaveStream($AudioStream)
    } else {
        $engine.SetInputToDefaultAudioDevice()
    }

    $null = Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier VoiceText
    $null = Register-ObjectEvent -InputObject $engine -EventName RecognizeCompleted -SourceIdentifier VoiceComplete
    $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    [Console]::WriteLine('ready')
    if (!$AudioStream) {
        if ([Console]::ReadLine() -ne 'finish') {
            $engine.RecognizeAsyncCancel()
            return
        }
        $engine.RecognizeAsyncStop()
    }

    $failure = 'recognition'
    $completed = Wait-Event -SourceIdentifier VoiceComplete -Timeout 8
    if (!$completed -or $completed.SourceEventArgs.Error) { throw $failure }
    $segments = @(Get-Event -SourceIdentifier VoiceText -ErrorAction SilentlyContinue | ForEach-Object {
        $_.SourceEventArgs.Result.Text
    })
    [Console]::WriteLine((@{ text = ($segments -join [Environment]::NewLine) } | ConvertTo-Json -Compress))
} catch {
    [Console]::WriteLine((@{ error = $failure } | ConvertTo-Json -Compress))
} finally {
    Unregister-Event -SourceIdentifier VoiceText -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier VoiceComplete -ErrorAction SilentlyContinue
    if ($engine) { $engine.Dispose() }
}
