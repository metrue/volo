# Security

volo runs agents that anyone holding an agent's URL can message, so a hole in it can mean someone else running commands on your machine. Reports are welcome.

## Reporting a vulnerability

Report it privately through [GitHub's private vulnerability reporting](https://github.com/metrue/volo/security/advisories/new), not in a public issue. Include the version or commit, the harness command involved, and the steps to reproduce.

You should get a reply within a week. Once a fix is released, the advisory is published with credit to you unless you ask otherwise.

## Scope

In scope:

- volo running more than the harness command it was given, with the options the docs list ([The harness command](docs/harness.md#the-harness-command)): for example a message's text reaching the harness as an option.
- A message, or a holder of an agent's URL, reaching something other than that agent's turns: the owner token, other agents, or the CLI's own flags.
- The server accepting a wrong or old credential, or telling a wrong link key apart from an agent that does not exist.

Out of scope, because the docs already say so ([Security model](docs/security.md#security-model)):

- What an agent does within what its harness command allows, including reading the volo state directory or other agents' tokens on that machine.
- Anything that needs the owner token or local access to your account.
