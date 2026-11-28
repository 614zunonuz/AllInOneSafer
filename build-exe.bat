@echo off
chcp 65001 >nul
set DOTNET=C:\Program Files\dotnet\dotnet.exe
set PROJ=%~dp0src\AllInOne\AllInOne.csproj
set OUT=%~dp0publish
set MSVC=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207
set SDK=C:\Program Files (x86)\Windows Kits\10
set PATH=%MSVC%\bin\Hostx64\x64;%PATH%
set INCLUDE=%MSVC%\include;%SDK%\include\10.0.22621.0\um;%SDK%\include\10.0.22621.0\shared;%SDK%\include\10.0.22621.0\ucrt;%SDK%\include\10.0.22621.0\winrt
set LIB=%MSVC%\lib\x64;%SDK%\Lib\10.0.22621.0\um\x64;%SDK%\Lib\10.0.22621.0\ucrt\x64
echo Native AOT publish (win-x64) ...
"%DOTNET%" publish "%PROJ%" -c Release -r win-x64 -p:PublishAot=true -p:IlcUseEnvironmentalTools=true -o "%OUT%"
if errorlevel 1 goto :fail
copy /Y "%OUT%\AllInOne.exe" "%~dp0AllInOne.exe" >nul
if errorlevel 1 goto :fail
echo.
echo Done: %~dp0AllInOne.exe
exit /b 0
:fail
echo.
echo Build failed.
exit /b 1
