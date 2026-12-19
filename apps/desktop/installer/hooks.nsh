; Styles the setup program (NSIS) to match the app: the cream and ink colours
; from design/tokens.css, Luna artwork, and the app's lowercase voice.
; Tauri includes this file before it builds the pages, so these settings apply.
; Artwork: nsis-sidebar.bmp and nsis-header.bmp, made from art.html.

; Welcome and finish pages: cream background, warm ink text.
!define MUI_BGCOLOR "F9F9F7"
!define MUI_TEXTCOLOR "3A3532"

!define MUI_WELCOMEPAGE_TITLE "welcome to outpost"
!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TEXT "your small business manager, by j+k adventures. orders, inventory, money and clients, all in one place.$\r$\n$\r$\nthis adds the program to your computer and your start menu. it only takes a moment."

; Pages with a top strip: Luna sits at its right-hand end.
!define MUI_HEADERIMAGE_RIGHT

; Folder page: plainer words.
!define MUI_DIRECTORYPAGE_TEXT_TOP "the program goes in this folder. most people leave it as it is."

; Installing page: the details list in ink on cream.
!define MUI_INSTFILESPAGE_COLORS "3A3532 F9F9F7"

; ...and a warm ink progress bar instead of Windows' green. Windows only
; honours bar colours once the bar's theme is switched off, so do that as
; installing starts. (1004 is the bar on NSIS's installing page.)
!macro NSIS_HOOK_PREINSTALL
  Push $0
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $0 $0 1004
  System::Call 'UxTheme::SetWindowTheme(p r0, w " ", w " ")'
  SendMessage $0 0x0409 0 0x0032353A ; PBM_SETBARCOLOR, ink 3A3532 as 0x00BBGGRR
  SendMessage $0 0x2001 0 0x00E0E8EA ; PBM_SETBKCOLOR, cream EAE8E0
  Pop $0
!macroend

; Ask before quitting halfway.
!define MUI_ABORTWARNING

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_TITLE "all set"
  !define MUI_FINISHPAGE_TITLE_3LINES
  !define MUI_FINISHPAGE_TEXT "outpost is ready. luna will be waiting for you."
!macroend
