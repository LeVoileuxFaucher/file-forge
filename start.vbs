Option Explicit
Dim shell, fso, base, launcher

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
launcher = base & "\launcher.pyw"

If Not fso.FileExists(launcher) Then WScript.Quit 1

shell.CurrentDirectory = base

' Lancement sans fenêtre : d'abord le lanceur Python windowless (pyw),
' puis pythonw, puis l'association .pyw en dernier recours.
On Error Resume Next
Err.Clear
shell.Run "pyw.exe """ & launcher & """", 0, False
If Err.Number = 0 Then WScript.Quit 0
Err.Clear
shell.Run "pythonw.exe """ & launcher & """", 0, False
If Err.Number = 0 Then WScript.Quit 0
Err.Clear
shell.Run """" & launcher & """", 0, False
WScript.Quit 0
