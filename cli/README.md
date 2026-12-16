# volo

Start an agent with one command. Reach it from anywhere. Run `volo up claude --name mile` in a project folder and the Claude Code, Codex, Pi or Cursor CLI you already use becomes an agent, `mile@laptop`, that you message from the chat in your browser, from your phone or from a terminal.

```sh
npm install -g @metrue/volo
volo up claude --name mile --cwd ~/code/mile
```

To reach the Claude Code or Pi session you are working in, start it with `volo claude` instead of `claude`, or `volo pi` instead of `pi`: it runs in your terminal as usual, and messages from the chat go in while it is idle.

Requires Node 22 or later. Documentation: https://volo.science and https://github.com/metrue/volo
