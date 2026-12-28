!macro customInstall
  ClearErrors
  FileOpen $0 "$INSTDIR\resources\facebook-tools-nsis-installed" w
  ${IfNot} ${Errors}
    FileClose $0
  ${EndIf}
!macroend
