@echo off
if not exist "%~dp0start_registrar.py" (
 echo Extract the entire ZIP first, then open this launcher in the extracted folder.
 pause
 exit /b 1
)
where py >nul 2>&1
if errorlevel 1 goto python
py -3 "%~dp0start_registrar.py"
goto done
:python
python "%~dp0start_registrar.py"
:done
pause
