# Design references

The social UI follows the existing Shalter tokens and component boundaries. The intended reference structure is:

- Instagram: compact feed cards, media-first posts, comments below a post, mobile bottom navigation and profile grids.
- Telegram Web A/K: dense navigation, restrained surfaces, keyboard-friendly interactions and existing Shalter messenger behavior.

Reference repositories are inspected only for UI patterns. Their backend, authentication, data model, branding and assets are not copied into Shalter.

## Access notes

- `Ajaxy/telegram-tt`: cloned to a temporary directory and contains a `LICENSE` file.
- `morethanwords/tweb`: shallow clone failed during transfer; no code was used.
- `AhmadZHassouneh/instagram-clone`: requested for temporary inspection; no code or assets are used in Shalter.
- Official references: `https://web.telegram.org/a/`, `https://web.telegram.org/k/`, `https://www.instagram.com/`.
