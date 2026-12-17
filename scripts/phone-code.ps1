$ErrorActionPreference = 'Stop'
$pin = [Console]::ReadLine()
if ($pin -notmatch '^[0-9]{8}$') { exit 1 }
Add-Type -AssemblyName PresentationFramework
$dialog = [Windows.Window]::new()
$dialog.Title = 'SET phone pairing'
$dialog.Width = 420
$dialog.Height = 250
$dialog.WindowStartupLocation = 'CenterScreen'
$dialog.ResizeMode = 'NoResize'
$dialog.Topmost = $true
$dialog.Background = '#171816'
$dialog.Foreground = '#F3EFDF'
$panel = [Windows.Controls.StackPanel]::new()
$panel.Margin = 22
$dialog.Content = $panel
function Add-PairingLabel([string]$text,[int]$size) {
    $label = [Windows.Controls.TextBlock]::new()
    $label.Text = $text
    $label.TextAlignment = 'Center'
    $label.FontSize = $size
    $label.Margin = 4
    $null = $panel.Children.Add($label)
    return $label
}
$null = Add-PairingLabel 'Enter this code on your iPhone' 18
$digits = Add-PairingLabel ($pin.Insert(4, ' ')) 44
$digits.FontFamily = 'Consolas'
$digits.Foreground = '#FF9463'
$countdown = Add-PairingLabel 'Valid for 2 minutes' 15
$null = Add-PairingLabel 'Only pair a phone you control.' 13
$until = [DateTime]::UtcNow.AddSeconds(120)
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromSeconds(1)
$timer.Add_Tick({
    $left = [Math]::Ceiling(($until - [DateTime]::UtcNow).TotalSeconds)
    if ($left -le 0) { $dialog.Close() }
    $countdown.Text = "Expires in $left seconds"
})
$timer.Start()
$null = $dialog.ShowDialog()
$timer.Stop()
