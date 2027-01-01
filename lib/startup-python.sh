if [ -n "$PY_UNPACKAGES" ]; then pip uninstall -y $PY_UNPACKAGES || exit 1; fi
if [ -f requirements.txt ]; then pip install --user -r requirements.txt || exit 1; fi
if [ -n "$PY_PACKAGES" ]; then pip install --user $PY_PACKAGES || exit 1; fi
exec python -u $PY_ARGS "$0"
