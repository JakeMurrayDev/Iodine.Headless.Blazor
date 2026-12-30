---
title: Menubar
subtitle: A menu bar providing commands and options for your application.
description: An unstyled, accessible Blazor menu bar component that provides commands and options for your application.
---

<demo name="menubar/hero"></demo>

## Anatomy

`Menubar` holds [Menu](/components/menu) roots, one per menu in the bar. Assemble the parts:

```razor title="Anatomy"
<Menubar>
    <MenuRoot TPayload="NoPayload">
        <MenuTrigger />
        <MenuPortal>
            <MenuBackdrop />
            <MenuPositioner>
                <MenuPopup>
                    <MenuArrow />
                    <MenuItem />
                    <MenuLinkItem />
                    <MenuSeparator />

                    <MenuSubmenuRoot>
                        <MenuSubmenuTrigger />
                    </MenuSubmenuRoot>

                    <MenuGroup>
                        <MenuGroupLabel />
                    </MenuGroup>

                    <MenuRadioGroup TValue="string">
                        <MenuRadioItem Value="@("list")">
                            <MenuRadioItemIndicator />
                        </MenuRadioItem>
                    </MenuRadioGroup>

                    <MenuCheckboxItem>
                        <MenuCheckboxItemIndicator />
                    </MenuCheckboxItem>

                    <MenuViewport />
                </MenuPopup>
            </MenuPositioner>
        </MenuPortal>
    </MenuRoot>
</Menubar>
```

## API reference

<api part="Menubar"></api>
