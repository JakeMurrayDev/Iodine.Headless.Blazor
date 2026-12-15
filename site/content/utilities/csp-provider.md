---
title: CSP Provider
subtitle: Configures how the components render inline style elements under a Content Security Policy.
description: A Blazor CSP provider component that puts a nonce on the inline style elements Iodine Headless Blazor components render, or turns those elements off.
---

## Anatomy

Wrap it around your app or a group of components:

```razor title="Anatomy"
<CspProvider Nonce="…">
    @* Your app or a group of components *@
</CspProvider>
```

Two components render an inline `<style>` element: [Scroll Area](/components/scroll-area)'s `ScrollAreaRoot` and [Select](/components/select)'s `SelectPopup`. The element holds the rule that hides native scrollbars. Under a strict Content Security Policy (CSP), the browser may block it unless it carries a matching [nonce](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/nonce) attribute.

`CspProvider` configures this for every component inside it; the nearest provider applies. It renders no element of its own. Without a provider, the components render the element with no nonce.

No component renders an inline `<script>` element. The library's JavaScript loads as files from `_content/Iodine.Headless.Blazor/`.

## Supplying a nonce

If your CSP blocks inline style elements, configure your server to:

1. Generate a random nonce per request
2. Include it in your CSP header (in `style-src-elem`)
3. Pass the same nonce to `CspProvider` when rendering

```csharp title="Program.cs"
app.Use(async (context, next) =>
{
    var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));
    context.Items["csp-nonce"] = nonce;
    context.Response.Headers.ContentSecurityPolicy = $"style-src-elem 'self' 'nonce-{nonce}'"; // and the rest of your policy
    await next();
});
```

Then read the nonce while the page renders on the server and hand it to the interactive part of your app as a parameter. A cascading value from a statically rendered component, such as `App.razor`, does not reach interactive components, so the provider belongs inside the interactive root:

```razor title="App.razor"
<Routes @rendermode="InteractiveServer" Nonce="@Nonce" />

@code {
    [CascadingParameter]
    private HttpContext? HttpContext { get; set; }

    private string? Nonce => HttpContext?.Items["csp-nonce"] as string;
}
```

```razor title="Routes.razor"
<CspProvider Nonce="@Nonce">
    <Router AppAssembly="typeof(Program).Assembly">
        <Found Context="routeData">
            <RouteView RouteData="routeData" />
        </Found>
    </Router>
</CspProvider>

@code {
    [Parameter]
    public string? Nonce { get; set; }
}
```

Every inline `<style>` element the components render inside the provider then carries the nonce, which your policy allows.

## Disable inline style elements

You can avoid a nonce by turning the inline style elements off and providing the rule yourself, in a stylesheet your policy already allows. The components still put the class `base-ui-disable-scrollbar` on the element whose scrollbars they hide: `ScrollAreaViewport`, `SelectPopup` while it is aligned with its trigger and has no `SelectList`, and `SelectList` while it shows scroll arrows.

```css title="app.css"
.base-ui-disable-scrollbar {
  scrollbar-width: none;
}

.base-ui-disable-scrollbar::-webkit-scrollbar {
  display: none;
}
```

Set `DisableStyleElements` to remove the elements:

```razor title="Disabling style elements"
<CspProvider DisableStyleElements="true">
    @* … *@
</CspProvider>
```

## Inline style attributes

`CspProvider` covers inline `<style>` elements, not inline `style` attributes such as `<div style="…">`. Several parts write style attributes, for example a positioner's coordinates and a slider's indicator, and so does your own `style` or `StyleValue`.

In CSP, `style-src` applies to both `<style>` elements and `style` attributes. To control only the elements, use `style-src-elem` instead. If your policy must also govern style attributes, the `style-src-attr` directive does, and the parts' style attributes need `'unsafe-inline'` there. Style attributes are a less severe risk than style elements, but this may not be acceptable in high-security environments.

Without `'unsafe-inline'`, the browser ignores the style attributes that Blazor writes. Popups are still placed, because JavaScript sets their coordinates through the DOM, which the policy doesn't restrict. But the hidden inputs of the form controls, such as a checkbox's, become visible next to the control, and styles you pass with `style` or `StyleValue` have no effect.

## API reference

<api part="CspProvider"></api>
