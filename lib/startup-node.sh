if [ -n "$UNNODE_PACKAGES" ]; then npm uninstall $UNNODE_PACKAGES || exit 1; fi
if [ -f package.json ]; then npm install --omit=dev || exit 1; fi
if [ -n "$NODE_PACKAGES" ]; then npm install $NODE_PACKAGES || exit 1; fi
case "$0" in
  *.ts) exec npx --yes tsx $NODE_ARGS "$0" ;;
  *) exec node $NODE_ARGS "$0" ;;
esac
