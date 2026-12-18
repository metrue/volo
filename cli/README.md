# volo

Start an agent with one command. Reach it from anywhere. Run `volo up claude --name app` in a project folder and the Claude Code, Codex, Pi or Cursor CLI you already use becomes an agent, `app@laptop`, that you message from the chat in your browser, from your phone or from a terminal.

```sh
npm install -g @metrue/volo
volo up claude --name app --cwd ~/code/app
```

To reach the Claude Code, Pi or Cursor session you are working in, start it with `volo claude` instead of `claude`, `volo pi` instead of `pi`, or `volo cursor` instead of `cursor-agent`: it runs in your terminal as usual, and messages from the chat go in while it is idle.

Requires Node 22 or later. Documentation: https://volo.science and https://github.com/metrue/volo
