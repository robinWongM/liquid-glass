# Liquid Glass

Faithful Liquid Glass w/ WebGPU and HTML-in-Canvas.

> Experimental. APIs and visuals may change between 0.x releases.

![](.github/media/hero.jpg)

![](.github/media/components-1.jpg)
![](.github/media/components-2.jpg)
![](.github/media/components-3.jpg)
![](.github/media/components-4.jpg)

![](.github/media/showcase.jpg)

```sh
npm install @robinwongm/liquid-glass
```

```tsx
import {GlassRoot, Glass} from '@robinwongm/liquid-glass';
import '@robinwongm/liquid-glass/style.css';

<GlassRoot>
  <img src="photo.jpg" />
  <Glass>Hello</Glass>
</GlassRoot>
```

## Try iOS 27.2

`GlassRoot` defaults to iOS 26.5. To try the experimental iOS 27.2 appearance and interactions, set the root's `platform`. In the demo, choose **Appearance → iOS 27.2** and adjust the Liquid Glass slider. The **Get started** example follows your selection.

```tsx
import {useState} from 'react';
import {GlassRoot, Glass, IOS27_2, Slider} from '@robinwongm/liquid-glass';
import '@robinwongm/liquid-glass/style.css';

function Example() {
  const [amount, setAmount] = useState(0.5);
  return (
    <GlassRoot platform={IOS27_2} tintAmount={amount} style={{width: 320, height: 180}}>
      <img src="photo.jpg" alt="" style={{position: 'absolute', width: '100%', height: '100%', objectFit: 'cover'}} />
      <Glass>Hello</Glass>
      <Slider aria-label="Glass tint" value={amount} onChange={setAmount} />
    </GlassRoot>
  );
}
```

For interactive changes, keep `platform` stable and control `tintAmount` with React state. The amount is clamped to 0–1 and defaults to 0.5 on `IOS27_2`. Nested roots inherit the amount unless they specify a platform or an amount of their own. iOS 26.5 ignores this prop.

`useGlassPlatform()` returns the selected platform. The live amount affects drawing only. For a fixed tint you can also use a standalone profile such as `ios27_2TintAmount(0.75)`.

## Known issues

- On the experimental 27.2 profile, a drag near a submenu boundary or a long press while items change can select a different action than on iOS. Menu animations and the Slider thumb during a second drag can also differ.
- Chromium 157: an HTML-in-Canvas bug can leave parts of the page undrawn while scrolling. Fixed in 158.
- Every change redraws the whole `GlassRoot`, so scrolling a large one is slow. Wrap the area that has glass, not the whole page.

Chromium 157+. Apache-2.0. Not affiliated with Apple.
