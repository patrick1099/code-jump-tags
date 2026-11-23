@echo off
if not defined CJT_NODE_BINARY (
  echo Set CJT_NODE_BINARY to an absolute Node executable path. 1>&2
  exit /b 2
)
"%CJT_NODE_BINARY%" "%~dp0sandboxed-code.cjs" %*
exit /b %ERRORLEVEL%
