@echo off
rem Builds libavif's avifenc, avifdec and avifgainmaputil with gain map support
rem (JPEG gain maps through libxml2), for the gain map AVIF variants.
rem
rem usage: scripts\build-libavif.cmd <libavif source folder> [tool folder]...
rem
rem The source is a clone of https://github.com/AOMediaCodec/libavif at a release
rem tag (v1.4.2 when this was written). aom, libjpeg, zlib, libpng, libyuv,
rem libxml2 and libargparse are fetched and built by libavif's own CMake files.
rem Needs Visual Studio 2026's C++ tools, CMake, Ninja and NASM, and Perl, which
rem Git for Windows brings. Give the folders that hold CMake, Ninja and NASM
rem after the source folder, unless they are on PATH.
setlocal
set "SRC=%~1"
if "%SRC%"=="" (
  echo usage: scripts\build-libavif.cmd ^<libavif source folder^> [tool folder]...
  exit /b 2
)
set "EXTRA="
:tools
shift
if "%~1"=="" goto found
set "EXTRA=%EXTRA%%~1;"
goto tools
:found
set "PERL=C:\Program Files\Git\usr\bin\perl.exe"
rem vcvars64 runs vswhere, which the Visual Studio Installer keeps here.
set "PATH=%PATH%;C:\Program Files (x86)\Microsoft Visual Studio\Installer"
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
rem Git's usr\bin goes last: its link.exe must not hide MSVC's.
set "PATH=%EXTRA%%PATH%;C:\Program Files\Git\usr\bin"
for %%T in (cmake ninja nasm) do (
  where %%T >nul 2>nul || (echo %%T is not on PATH & exit /b 1)
)
cmake -S "%SRC%" -B "%SRC%\build" -G Ninja -DCMAKE_BUILD_TYPE=Release ^
  -DBUILD_SHARED_LIBS=OFF -DAVIF_BUILD_APPS=ON ^
  -DAVIF_CODEC_AOM=LOCAL -DAVIF_CODEC_DAV1D=OFF ^
  -DAVIF_JPEG=LOCAL -DAVIF_ZLIBPNG=LOCAL -DAVIF_LIBYUV=LOCAL -DAVIF_LIBXML2=LOCAL ^
  "-DPERL_EXECUTABLE=%PERL%" || exit /b 1
cmake --build "%SRC%\build" --parallel || exit /b 1
echo built: "%SRC%\build\avifenc.exe" "%SRC%\build\avifgainmaputil.exe"
