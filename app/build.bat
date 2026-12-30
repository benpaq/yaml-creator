@echo off
rem Builds app\out\YamlCreator.exe with the C# compiler that ships with Windows.
rem Needs dist\site (npm run build) and packages\WebView2 (see the build workflow).
setlocal
cd /d "%~dp0"
set "FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319"
set "WV=packages\WebView2"
if not exist out mkdir out
"%FW%\csc.exe" /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ /out:out\YamlCreator.exe ^
    /win32icon:YamlCreator.ico /win32manifest:app.manifest ^
    /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:"%FW%\System.Web.Extensions.dll" ^
    /r:"%WV%\lib\net462\Microsoft.Web.WebView2.Core.dll" /r:"%WV%\lib\net462\Microsoft.Web.WebView2.WinForms.dll" ^
    src\*.cs
if errorlevel 1 exit /b 1
copy /y "%WV%\lib\net462\Microsoft.Web.WebView2.Core.dll" out\ >nul
copy /y "%WV%\lib\net462\Microsoft.Web.WebView2.WinForms.dll" out\ >nul
copy /y "%WV%\runtimes\win-x64\native\WebView2Loader.dll" out\ >nul
xcopy /e /i /y /q ..\dist\site out\site >nul
echo Built app\out\YamlCreator.exe
