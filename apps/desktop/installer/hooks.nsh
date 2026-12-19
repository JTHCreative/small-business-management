; Styles the setup program (NSIS) to match the app: the cream and ink colours
; from design/tokens.css, Luna artwork, and the app's lowercase voice.
; Tauri includes this file before it builds the pages, so these settings apply.
; Artwork: nsis-sidebar.bmp and nsis-header.bmp, made from art.html.

; Welcome and finish pages: cream background, warm ink text.
!define MUI_BGCOLOR "F9F9F7"
!define MUI_TEXTCOLOR "3A3532"

!define MUI_WELCOMEPAGE_TITLE "welcome to small business management"
!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TEXT "orders, inventory, money and clients, all in one place.$\r$\n$\r$\nthis adds the program to your computer and your start menu. it only takes a moment."

; Pages with a top strip: Luna sits at its right-hand end.
!define MUI_HEADERIMAGE_RIGHT

; Folder page: plainer words.
!define MUI_DIRECTORYPAGE_TEXT_TOP "the program goes in this folder. most people leave it as it is."

; Installing page: a warm ink bar on cream instead of the standard green.
!define MUI_INSTFILESPAGE_PROGRESSBAR "colored"
!define MUI_INSTFILESPAGE_COLORS "3A3532 EAE8E0"

; Ask before quitting halfway.
!define MUI_ABORTWARNING

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_TITLE "all set"
  !define MUI_FINISHPAGE_TITLE_3LINES
  !define MUI_FINISHPAGE_TEXT "small business management is ready. luna will be waiting for you."
!macroend
