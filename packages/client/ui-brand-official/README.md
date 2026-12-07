---
description: "Pisces sidebar branding and an overhead ASCII lagoon on the blank home."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-brand-official

English | [中文](README.zh.md)

## Summary

Pisces displays a cool blue hammerhead, a barred tiger shark and a slate-grey shark on its blank Web and Desktop home. The decorative canvas sits below the conversation controls and sends no model requests.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The shipped Web and Desktop profiles load the plugin. The sidebar uses the Pisces mark and wordmark in both local and official build profiles.

### Choosing the profile

The frame follows the blank home lifecycle. Starting a conversation unmounts the scene.

### Home feedback

The ambient scene opens immediately. Each animal has its own route and swimming cycle. Reduced motion shows a still frame. Hidden tabs and offscreen canvases pause the animation.

The spine constraints, anatomical profiles and fin sampling are adapted from [ascii-sharks](https://github.com/stackedlol/ascii-sharks). The package includes its [MIT license](LICENSE.ascii-sharks). Each animal sheds a short-lived wake. The rest of the canvas stays transparent over the sea-salt gradient.

### Replacing the brand

A deployment with its own identity leaves this package out and composes another package that occupies the sidebar slots and the `conversation.hero.frame` layer — and the hero-mark slot, which this package leaves on its fallback. Occupying a slot is the only composition route; the artwork identity is not configurable.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Twenty joints follow each head through its turns. A travelling wave increases towards the tail. At up to 30 frames per second the renderer samples the articulated outline on a square screen grid, combining translucent tiles with centred glyphs. The browser entry is [src/client/index.ts](src/client/index.ts).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the brand surface is not enough. They move from the slots this package occupies to the shell that renders them.

- [ui-sidebar](../ui-sidebar/README.md) — declares `sidebar.brand.mark` and `sidebar.brand.name` and renders their fallbacks.
- [ui-conversation](../ui-conversation/README.md) — declares `conversation.hero.brand.mark` in the hero and the `conversation.hero.frame` layer this package occupies.
- [Web client architecture](../../../docs/subsystems/web-client.md) — how browser plugin rows load and register slots.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package contributes browser presentation only; nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define how brand presentation is supplied. They are current package constraints, not a brand-design comparison or a task backlog.

- **One occupant set** — alternative presentation belongs in another Cordis package occupying the same slots.
- **Decorative rendering requires Canvas 2D** — the surrounding workspace remains usable when rendering is unavailable.
- **The browser title is independent** — `DSH_CLIENT_TITLE` selects title text at build time rather than through a UI slot.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
