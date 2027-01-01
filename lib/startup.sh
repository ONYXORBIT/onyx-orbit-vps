# Onyx startup: $0 = main file. Variables come from the Startup page.
set -f
say() { echo "[onyx] $*"; }

if [ -n "$GIT_ADDRESS" ] && [ "$USER_UPLOAD" != "1" ]; then
  command -v git >/dev/null || { say "This Docker image has no git. Choose another image."; exit 1; }
  if [ -n "$GIT_TOKEN" ]; then
    printf '%s\n' '#!/bin/sh' 'case "$1" in Username*) printf %s "${GIT_USERNAME:-git}";; *) printf %s "$GIT_TOKEN";; esac' > /tmp/askpass
    chmod 700 /tmp/askpass
    export GIT_ASKPASS=/tmp/askpass
  fi
  export GIT_TERMINAL_PROMPT=0
  if ! git rev-parse --verify -q HEAD >/dev/null 2>&1; then
    say "Cloning $GIT_ADDRESS"
    git init -q || exit 1
    git remote remove origin 2>/dev/null
    git remote add origin "$GIT_ADDRESS" || exit 1
    git fetch -q --depth 1 origin "${BRANCH:-HEAD}" || { say "Could not download the repository."; exit 1; }
    # files that the repository would overwrite are moved aside, not lost
    git -c core.quotePath=false ls-tree -r --name-only FETCH_HEAD | while IFS= read -r f; do
      if [ -f "$f" ]; then mkdir -p ".onyx-before-git/$(dirname "$f")" && mv "$f" ".onyx-before-git/$f"; fi
    done
    git checkout -q -B "${BRANCH:-main}" FETCH_HEAD || exit 1
  elif [ "$AUTO_UPDATE" = "1" ]; then
    say "Updating from Git"
    git remote set-url origin "$GIT_ADDRESS"
    if git fetch -q origin "${BRANCH:-HEAD}" && git merge -q --ff-only FETCH_HEAD; then say "Up to date."
    else say "Update failed, starting the current files."; fi
  fi
fi
