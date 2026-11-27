@echo off
title So Chu Nhiem So - toihocai.com

echo ============================================================================
echo        SO CHU NHIEM SO - KHOI CHAY CUC BO / MANG LAN NHA TRUONG
echo        Phat trien ^& phat hanh mien phi boi toihocai.com
echo ============================================================================
echo.

cd /d "%~dp0"

if not exist "package.json" goto :err_not_extracted
if not exist "server.ts" goto :err_not_extracted

where node >nul 2>&1
if errorlevel 1 goto :err_no_node

where npm >nul 2>&1
if errorlevel 1 goto :err_no_node

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Da phat hien Node.js %NODE_VER%

node -e "const p=process.versions.node.split('.').map(Number); process.exit((p[0]>22||(p[0]===22&&p[1]>=12)||(p[0]===20&&p[1]>=19))?0:1)"
if errorlevel 1 goto :err_old_node

if not exist "node_modules\.bin\tsx.cmd" goto :do_install
if not exist "node_modules\vite\package.json" goto :do_install
goto :start_app

:do_install
echo.
echo [1/3] Dang cai dat thu vien lan dau (chi chay 1 lan, mat khoang 1-2 phut)...
echo       Vui long giu ket noi Internet va cho den khi hoan tat...
echo.
call npm install --no-audit --no-fund
if not errorlevel 1 goto :verify_install

echo.
echo [THU LAI] Dang thu cai dat lai o che do tuong thich (--legacy-peer-deps)...
echo.
call npm install --legacy-peer-deps --no-audit --no-fund
if errorlevel 1 goto :err_install_failed

:verify_install
if not exist "node_modules\.bin\tsx.cmd" goto :err_install_failed

:start_app
rem Ban chinh thuc: chi phuc vu thu muc dist, khong de lo thu muc data/ va ma nguon ra mang LAN
if exist "dist\index.html" goto :run_server
echo.
echo [2/3] Dang dong goi giao dien ban chinh thuc (chi lam 1 lan, khoang 30-60 giay)...
echo.
call npm run build
if errorlevel 1 goto :err_build_failed
if not exist "dist\index.html" goto :err_build_failed

:run_server
echo.
echo [3/3] Dang khoi dong may chu So Chu Nhiem So...
echo       Trinh duyet se tu dong mo http://localhost:3000 ngay khi san sang.
echo       (Lan dau co the mat 5-10 giay de khoi tao.)
echo.

set AUTO_OPEN_BROWSER=true
set NODE_ENV=production
call npm run start
set EXIT_CODE=%errorlevel%

echo.
if not "%EXIT_CODE%"=="0" (
    echo [LOI] May chu da dung voi ma loi %EXIT_CODE%.
    echo Neu can ho tro, hay chup anh man hinh cua so den nay.
) else (
    echo May chu So Chu Nhiem So da dung.
)
echo.
pause
exit /b %EXIT_CODE%

:err_not_extracted
echo [LOI] Khong tim thay tep package.json hoac server.ts!
echo.
echo Nguyen nhan pho bien: Ban dang bam chay truc tiep BEN TRONG tep ZIP
echo ma chua giai nen.
echo.
echo Cach sua:
echo   1. Dong cua so nay.
echo   2. Bam chuot phai vao tep so-chu-nhiem-so.zip
echo   3. Chon "Extract All..." ^(Giai nen tat ca^) ra mot thu muc rieng
echo      ^(vi du: D:\so-chu-nhiem-so^).
echo   4. Mo thu muc vua giai nen va bam dup lai CHAY_UNG_DUNG.bat.
echo.
pause
exit /b 1

:err_no_node
echo [LOI] May tinh nay chua cai dat Node.js ^(hoac chua khoi dong lai sau khi cai^).
echo.
echo Cach sua:
echo   1. Truy cap trang chinh thuc: https://nodejs.org
echo   2. Tai va cai dat phien ban "22 LTS" ^(hoac "24 LTS"^).
echo   3. Bam Next lien tuc de cai mac dinh.
echo   4. Cai xong, bam dup lai tep CHAY_UNG_DUNG.bat nay.
echo.
pause
exit /b 1

:err_old_node
echo [LOI] Phien ban Node.js hien tai ^(%NODE_VER%^) da qua cu!
echo.
echo Ung dung can Node.js tu 20.19 tro len ^(khuyen dung Node.js 22 LTS^).
echo.
echo Cach sua:
echo   1. Truy cap: https://nodejs.org
echo   2. Tai va cai dat de nang cap len ban 22 LTS moi nhat.
echo   3. Cai xong, bam dup lai tep CHAY_UNG_DUNG.bat nay.
echo.
pause
exit /b 1

:err_build_failed
echo.
echo [LOI] Dong goi giao dien ^(npm run build^) that bai!
echo Hay chup anh man hinh cua so nay de duoc ho tro.
echo.
pause
exit /b 1

:err_install_failed
echo.
echo [LOI] Cai dat thu vien ^(npm install^) that bai!
echo.
echo Hay kiem tra:
echo   1. May tinh dang co ket noi Internet ^(chi can o lan chay dau tien^).
echo   2. Thu muc giai nen khong nam trong o dia bi chan quyen ghi ^(nen de o D:\so-chu-nhiem-so^).
echo   3. Xem dong bao loi mau do/trang o phia tren de biet chi tiet.
echo.
pause
exit /b 1
