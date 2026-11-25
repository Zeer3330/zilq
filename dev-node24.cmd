@echo off
rem Folia 需要 Node >= 24；本机系统 Node 是 22，所以用便携版。
rem 用法： dev-node24.cmd            -> npm run dev:electron
rem        dev-node24.cmd <script>   -> npm run <script>
setlocal
set "PATH=F:\Program\tools\node-v24.22.3-win-x64;%PATH%"
if "%~1"=="" (
  call npm run dev:electron
) else (
  call npm run %*
)
endlocal
