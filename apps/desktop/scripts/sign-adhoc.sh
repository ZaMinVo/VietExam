#!/bin/sh
# Ký ad-hoc (không cần chứng chỉ) bản mas để thử App Sandbox trên máy này. Không dùng để phát hành.
# Dùng: sh scripts/sign-adhoc.sh release/mas-arm64/VietExam.app
set -eu
app=$1
build=$(cd "$(dirname "$0")/../build" && pwd)
# Electron trong sandbox cần app group "<TeamID>.<bundle id>" để các tiến trình nói chuyện với nhau.
# Bản nộp store lấy TeamID từ chứng chỉ; ở đây dùng TeamID GIẢ, chỉ cho bản thử tại máy.
team=ADHOCTEST0
bundle=$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")
plutil -replace ElectronTeamID -string "$team" "$app/Contents/Info.plist"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Chỉ app chính khai app group; thêm vào helper (kế thừa) thì GPU và network service thoát ngay.
cp "$build/entitlements.mas.plist" "$tmp/mas.plist"
cp "$build/entitlements.mas.inherit.plist" "$tmp/mas.inherit.plist"
/usr/libexec/PlistBuddy -c 'Add :com.apple.security.application-groups array' \
  -c "Add :com.apple.security.application-groups:0 string $team.$bundle" "$tmp/mas.plist"
# VIETEXAM_AUTOMATION=1: thêm network.server cho RIÊNG bản thử để Playwright nối qua CDP.
if [ "${VIETEXAM_AUTOMATION:-}" = 1 ]; then
  plutil -insert 'com\.apple\.security\.network\.server' -bool true "$tmp/mas.plist"
fi
sign() { codesign --force --sign - --timestamp=none "$@"; }

# Ký từ trong ra ngoài: mã lồng bên trong phải được ký trước gói chứa nó.
find "$app/Contents/Frameworks" -type f \( -name '*.dylib' -o -name '*.so' -o -name chrome_crashpad_handler -o -name ShipIt \) |
  while read -r file; do sign --entitlements "$tmp/mas.inherit.plist" "$file"; done
for helper in "$app"/Contents/Frameworks/*.app; do
  sign --entitlements "$tmp/mas.inherit.plist" "$helper"
done
for framework in "$app"/Contents/Frameworks/*.framework; do sign "$framework"; done
for login in "$app"/Contents/Library/LoginItems/*.app; do
  [ -d "$login" ] && sign --entitlements "$tmp/mas.inherit.plist" "$login"
done
sign --entitlements "$tmp/mas.plist" "$app"
codesign --verify --deep --strict "$app"
