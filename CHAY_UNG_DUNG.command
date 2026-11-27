#!/bin/bash

cd "$(dirname "$0")" || exit 1

echo "============================================================================"
echo "       SO CHU NHIEM SO - KHOI CHAY CUC BO / MANG LAN NHA TRUONG"
echo "       Phat trien & phat hanh mien phi boi toihocai.com"
echo "============================================================================"
echo ""

if [ ! -f "package.json" ] || [ ! -f "server.ts" ]; then
  echo "[LOI] Khong tim thay tep package.json! Hay giai nen tep ZIP ra thu muc rieng truoc khi chay."
  read -r -p "Nhan Enter de dong..."
  exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[LOI] May Mac nay chua cai dat Node.js."
  echo ""
  echo "Vui long tai va cai dat Node.js phien ban 22 LTS tro len tai:"
  echo "  https://nodejs.org"
  echo ""
  echo "Sau khi cai xong, bam dup lai tep CHAY_UNG_DUNG.command nay."
  read -r -p "Nhan Enter de dong..."
  exit 1
fi

NODE_VER=$(node -v)
echo "[OK] Da phat hien Node.js $NODE_VER"

if ! node -e "const p=process.versions.node.split('.').map(Number); process.exit((p[0]>22||(p[0]===22&&p[1]>=12)||(p[0]===20&&p[1]>=19))?0:1)"; then
  echo "[LOI] Phien ban Node.js hien tai ($NODE_VER) da qua cu!"
  echo "Vui long nang cap len Node.js 22 LTS tai: https://nodejs.org"
  read -r -p "Nhan Enter de dong..."
  exit 1
fi

if [ ! -x "node_modules/.bin/tsx" ] || [ ! -f "node_modules/vite/package.json" ]; then
  echo ""
  echo "[1/3] Dang cai dat thu vien lan dau (chi chay 1 lan, mat khoang 1-2 phut)..."
  if ! npm install --no-audit --no-fund; then
    echo ""
    echo "[THU LAI] Dang thu cai dat lai o che do tuong thich (--legacy-peer-deps)..."
    if ! npm install --legacy-peer-deps --no-audit --no-fund; then
      echo ""
      echo "[LOI] Cai dat thu vien that bai. Kiem tra ket noi Internet va thu lai."
      read -r -p "Nhan Enter de dong..."
      exit 1
    fi
  fi
fi

# Ban chinh thuc: chi phuc vu thu muc dist, khong de lo thu muc data/ va ma nguon ra mang LAN
if [ ! -f "dist/index.html" ]; then
  echo ""
  echo "[2/3] Dang dong goi giao dien ban chinh thuc (chi lam 1 lan, khoang 30-60 giay)..."
  if ! npm run build || [ ! -f "dist/index.html" ]; then
    echo ""
    echo "[LOI] Dong goi giao dien (npm run build) that bai."
    read -r -p "Nhan Enter de dong..."
    exit 1
  fi
fi

echo ""
echo "[3/3] Dang khoi dong may chu So Chu Nhiem So..."
echo "      Trinh duyet se tu dong mo http://localhost:3000 ngay khi san sang."
echo ""

AUTO_OPEN_BROWSER=true NODE_ENV=production npm run start
EXIT_CODE=$?

echo ""
if [ "$EXIT_CODE" -ne 0 ]; then
  echo "[LOI] May chu da dung voi ma loi $EXIT_CODE."
fi
read -r -p "Nhan Enter de dong..."
exit "$EXIT_CODE"
