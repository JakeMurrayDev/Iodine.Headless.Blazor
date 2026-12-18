---
title: Forms
subtitle: A guide to building forms with Iodine Headless Blazor components.
description: Build accessible forms with Iodine Headless Blazor's Form, Field and Fieldset, Blazor's EditForm and DataAnnotations, and your own validation in C#.
---

The form controls extend the browser's [constraint validation API](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#the-constraint-validation-api), so you can build forms that collect user input or control an interface. They also work with Blazor's own form system, [`EditForm` and DataAnnotations](#editform-and-dataannotations), and with [form state you manage yourself](#managing-field-state-yourself) in C#.

<demo name="forms/hero"></demo>

## Naming form controls

Form controls must have an accessible name so that assistive technologies recognize them. Use the label strategy below for each kind of control.

### Input controls

Use `FieldLabel` or a native `<label>` to label these controls:

- [Input](/components/input)
- [Number Field](/components/number-field)
- [OTP Field](/components/otp-field)
- [Checkbox](/components/checkbox)
- [Radio](/components/radio-group)
- [Switch](/components/switch)

For an [Autocomplete](/components/autocomplete), or a [Combobox](/components/combobox) whose input is outside the popup, use `FieldLabel`, or give a visible `<label>` an `id` and point the input's `aria-labelledby` at it. A separate `<label for>` alone is not enough: while the list is open, the rest of the page is hidden from screen readers, and Chromium then drops the label from the input's name.

A `FieldLabel` that encloses a `CheckboxRoot`, a `RadioRoot` or a `SwitchRoot` labels it implicitly:

```razor title="Implicitly labeling a switch"
<FieldRoot>
    <FieldLabel>
        <SwitchRoot />
        Developer mode
    </FieldLabel>
    <FieldDescription>Enables extra tools for web developers</FieldDescription>
</FieldRoot>
```

### Trigger-based controls

- Combobox (input inside the popup): use `ComboboxLabel`.
- [Select](/components/select): use `SelectLabel`.
- [Slider](/components/slider): use `SliderLabel`. For a slider with several thumbs, also give each `SliderThumb` an `aria-label` to tell the thumbs apart.

### Fallback

When no visible label is rendered, give the form control itself an `aria-label`.

### Describing the control

`FieldDescription` gives the control its accessible description:

```razor title="Labeling select and slider"
<Form>
    <FieldRoot>
        <SelectRoot TValue="string">
            <SelectLabel>Time zone</SelectLabel>
            <SelectTrigger />
        </SelectRoot>
        <FieldDescription>Used for notifications and reminders</FieldDescription>
    </FieldRoot>

    <FieldRoot>
        <SliderRoot DefaultValue="50">
            <SliderLabel>Zoom level</SliderLabel>
            <FieldDescription>Adjust the size of the user interface</FieldDescription>
            <SliderControl>
                <SliderTrack>
                    <SliderThumb />
                </SliderTrack>
            </SliderControl>
        </SliderRoot>
    </FieldRoot>
</Form>
```

### Labeling control groups

Compose a [Fieldset](/components/fieldset) when one label applies to several controls, such as a range slider with two thumbs or a section that combines several inputs. Render the fieldset as the group itself with a `RenderFunction`, passing its attributes on, so that its `FieldsetLegend` names the group. For checkbox and radio groups, keep the group's label in `FieldsetLegend` and wrap each option in a `FieldItem`:

```razor title="Composing range slider and radio group with fieldset"
<Form>
    <FieldRoot>
        <FieldsetRoot>
            <RenderFunction Context="props">
                <SliderRoot DefaultValues="priceRange" @attributes="props.Attributes">@props.ChildContent</SliderRoot>
            </RenderFunction>
            <ChildContent>
                <FieldsetLegend>Price range</FieldsetLegend>
                <SliderControl>
                    <SliderTrack>
                        <SliderThumb Index="0" aria-label="Minimum price" />
                        <SliderThumb Index="1" aria-label="Maximum price" />
                    </SliderTrack>
                </SliderControl>
            </ChildContent>
        </FieldsetRoot>
    </FieldRoot>

    <FieldRoot>
        <FieldsetRoot>
            <RenderFunction Context="props">
                <RadioGroup TValue="string" @attributes="props.Attributes">@props.ChildContent</RadioGroup>
            </RenderFunction>
            <ChildContent>
                <FieldsetLegend>Storage type</FieldsetLegend>
                <RadioRoot TValue="string" Value="@("ssd")" />
                <RadioRoot TValue="string" Value="@("hdd")" />
            </ChildContent>
        </FieldsetRoot>
    </FieldRoot>
</Form>

@code {
    private readonly double[] priceRange = [20, 80];
}
```

A `FieldItem` around each checkbox or radio option gives every control its own label and description:

```razor title="Explicitly labeling checkboxes in a checkbox group"
<FieldRoot>
    <FieldsetRoot>
        <RenderFunction Context="props">
            <CheckboxGroup @attributes="props.Attributes">@props.ChildContent</CheckboxGroup>
        </RenderFunction>
        <ChildContent>
            <FieldsetLegend>Backup schedule</FieldsetLegend>
            <FieldItem>
                <CheckboxRoot Value="daily" />
                <FieldLabel>Daily</FieldLabel>
                <FieldDescription>Daily at 00:00</FieldDescription>
            </FieldItem>
            <FieldItem>
                <CheckboxRoot Value="monthly" />
                <FieldLabel>Monthly</FieldLabel>
                <FieldDescription>On the 5th of every month at 23:59</FieldDescription>
            </FieldItem>
        </ChildContent>
    </FieldsetRoot>
</FieldRoot>
```

## Building form fields

Give `FieldRoot` a `Name` to include the value of the control it wraps when the enclosing form is submitted. The field's name takes precedence over a name on the control:

```razor title="Assigning field name to combobox"
<Form>
    <FieldRoot Name="country">
        <ComboboxRoot TValue="string" Items="countries">
            <FieldLabel>Country of residence</FieldLabel>
            <ComboboxInput />
        </ComboboxRoot>
    </FieldRoot>
</Form>
```

## Submitting data

`Form` validates every field when it is submitted, and blocks the submission while any field is invalid. A submission that passed validation runs `OnSubmit`, then `OnFormSubmit`; both receive a `FormSubmitEventArgs`.

With `OnSubmit` alone, the browser then submits the form natively, to its `action`. Call `args.PreventNativeSubmit()` in it to handle the submission yourself:

```razor title="Handling the submission in OnSubmit"
<Form OnSubmit="SubmitAsync">
    ...
</Form>

@code {
    [Inject]
    private HttpClient Http { get; set; } = null!;

    private async Task SubmitAsync(FormSubmitEventArgs args)
    {
        // Keep the browser from submitting the form itself.
        args.PreventNativeSubmit();

        await Http.PostAsJsonAsync("https://api.example.com", args.Values.ToDictionary());
    }
}
```

With `OnFormSubmit`, the browser never submits the form, and you receive the values of its named fields as `args.Values`, a read-only dictionary by field name. Read a value with `TryGetValue<T>`: a `FieldControl` gives a `string`, a number field a `double`, a switch or a checkbox a `bool`.

```razor title="Submission using OnFormSubmit"
<Form OnFormSubmit="SubmitAsync">
    ...
</Form>

@code {
    [Inject]
    private HttpClient Http { get; set; } = null!;

    private async Task SubmitAsync(FormSubmitEventArgs args)
    {
        args.Values.TryGetValue("id", out string? id);
        args.Values.TryGetValue("quantity", out double quantity);

        var payload = new { product_id = id, order_quantity = quantity };
        await Http.PostAsJsonAsync("https://api.example.com", payload);
    }
}
```

The [Form](/components/form) page has the full API.

## Constraint validation

The form controls support the native HTML validation attributes for many validation rules:

- `required` makes a field required.
- `minlength` and `maxlength` set the valid length of a text field.
- `pattern` sets a regular expression that the field's value must match.
- `step` sets an increment that a numeric field's value must be a whole multiple of.

```razor title="Defining constraint validation on a text field"
<FieldRoot Name="website">
    <FieldControl type="url" required pattern="https?://.*" />
    <FieldError />
</FieldRoot>
```

Controls that are not native inputs, such as a select or a checkbox, render a hidden input to take part in native form submission and validation. When the browser's own validation messages are on (a plain `<form>`, or a `Form` with `NoValidate="false"`; `Form` turns them off by default because the fields render their own), the message points at that hidden input. To anchor it near the control, give the field a `Name`, and wrap the control in a relatively positioned container:

```razor title="Positioning hidden inputs"
<FieldRoot Name="apple">
    <SelectRoot TValue="string">
        <SelectLabel>Apple</SelectLabel>
        <div class="relative">
            <SelectTrigger />
        </div>
    </SelectRoot>
</FieldRoot>
```

## Custom validation

To add your own validation logic, give `FieldRoot` a `Validate` function. It runs after the native constraints pass, receives the value and the values of the enclosing form as `FieldValidationArguments`, and returns the error messages, or `null` when the value is valid. A `string` or a `string` array converts to the `FieldValidationResult` it returns. The function can be asynchronous: while it runs, the field's validity is unknown, and a pending check does not keep the form from submitting.

`ValidationMode` sets when the field validates:

- `ValidationMode.OnSubmit` (the default) validates every field when the enclosing `Form` is submitted, and again on every change after the first submission.
- `ValidationMode.OnBlur` validates the field when focus leaves it. A message that appears then can push down the button the user is about to click, and the click misses it. Keep room for the message in your layout.
- `ValidationMode.OnChange` validates the field whenever its value changes, for example after each keypress in a text field, or when a checkbox is checked or unchecked.

A field without its own mode uses the enclosing form's `ValidationMode`. `ValidationDebounceTime`, in milliseconds or as a `TimeSpan`, delays validation on change, for asynchronous checks or text fields that validate on every keypress.

```razor title="Text input using custom asynchronous validation"
<FieldRoot Name="username"
           ValidationMode="ValidationMode.OnChange"
           ValidationDebounceTime="300"
           Validate="ValidateUsernameAsync">
    <FieldControl required minlength="3" />
    <FieldError />
</FieldRoot>

@code {
    [Inject]
    private HttpClient Http { get; set; } = null!;

    private async ValueTask<FieldValidationResult?> ValidateUsernameAsync(FieldValidationArguments args)
    {
        string value = args.Value as string ?? string.Empty;

        if (value == "admin")
        {
            // Return the error message when the value is invalid.
            return "Reserved for system use.";
        }

        // Check the availability of the username with an external API.
        bool available = await Http.GetFromJsonAsync<bool>($"https://api.example.com/usernames/{Uri.EscapeDataString(value)}");

        if (!available)
        {
            return $"{value} is unavailable.";
        }

        // Return null when the value is valid.
        return null;
    }
}
```

## Server-side validation

Give the errors returned by validation on the server, after a submission, to the form's `Errors` parameter. They are merged into the fields' own state for display.

`Errors` takes a `FormErrors` instance, keyed by field name, whose values are an error message or an array of messages. Give the form a new instance to replace its errors: the form does not watch an instance for changes. As soon as a field's value changes, the field stops showing its error from `Errors`.

A `FieldError` with a `Match` shows only while that check fails, so it doesn't show an error from the server. Give a field whose errors can come from the server a plain `<FieldError />` as well.

```razor title="Displaying errors returned by server-side validation"
<Form Errors="errors" OnFormSubmit="SubmitAsync">
    <FieldRoot Name="promoCode">
        <FieldControl />
        <FieldError />
    </FieldRoot>
</Form>

@code {
    private FormErrors errors = new();

    private async Task SubmitAsync(FormSubmitEventArgs args)
    {
        errors = await SubmitToServerAsync(args.Values);
    }

    private static async Task<FormErrors> SubmitToServerAsync(FormValues values)
    {
        await Task.Delay(500);
        return new FormErrors { ["promoCode"] = "This promo code has expired" };
    }
}
```

On Blazor Server, `OnFormSubmit` already runs on the server, so it can validate there and return the errors directly. On WebAssembly, send the values to an API with `HttpClient` and read the errors from its response. The [Form](/components/form#returning-errors-from-a-server) page has a live demo.

## Validating with a validator component

A validation library plugs into `Form` through a component placed inside it. The component receives the form as an `IFormValidationHost` cascading parameter and registers an `IFormValidator`. The form then calls it at the same points where a field runs its own `Validate`: on change or blur, as each field's `ValidationMode` says, when `ValidateAsync` is called, and on every submission. Unlike a field's own asynchronous check, a submission waits for every validator, and an error it reports blocks the submission.

```razor title="SignUpValidator.razor"
@implements IFormValidator
@implements IDisposable

@code {
    private IDisposable? registration;

    [CascadingParameter]
    private IFormValidationHost? Host { get; set; }

    [Parameter, EditorRequired]
    public SignUp Model { get; set; } = null!;

    protected override void OnInitialized() =>
        registration = Host?.AddValidator(this);

    public void Dispose() => registration?.Dispose();

    public ValueTask<FormValidationResult> ValidateAsync(FormValidationRequest request, CancellationToken cancellationToken)
    {
        FormValidationResult result = new();
        if (string.IsNullOrEmpty(Model.Email))
        {
            result.Add(new FieldIdentifier(Model, nameof(SignUp.Email)), "Enter your email address.");
        }

        if (Model.Password != Model.Confirm)
        {
            result.AddFormMessage("The passwords do not match.");
        }

        return ValueTask.FromResult(result);
    }
}
```

A message finds its field by the `FieldIdentifier` of a control bound with `@bind-Value`, as `EditForm` matches them, or by the field's `Name`; rows bound in a `@foreach` each get their own messages. A message no field shows, such as `AddFormMessage`, renders in `FormErrorSummary`, which takes focus when only its messages block a submission. `MessageSeverity.Warning` messages never block: they reach the field's `FieldValidity` state as `Warnings`, to render inside `FieldDescription`.

```razor title="Form with a validator component and a summary"
<Form OnFormSubmit="SubmitAsync">
    <SignUpValidator Model="model" />
    <FormErrorSummary />
    <FieldRoot>
        <FieldLabel>Email</FieldLabel>
        <FieldControl @bind-Value="model.Email" />
        <FieldError />
    </FieldRoot>
</Form>
```

While a validator runs, the parts of the field it validates render `data-validating`, and the form element renders it during a submission's validation. A pass reports only on the field that changed, so typing in one field never shows errors on fields the user has not reached; a result whose `IsComplete` is `true` (the default) also clears the validator's messages that it no longer reports elsewhere.

## Displaying errors

`FieldError` with no child content shows the field's error message, including the browser's own message for a native constraint, while the field is invalid. `Match` shows it only while one validity flag is set, which lets you write each message yourself and localize it in your own code:

```razor title="Customizing error message for a required field"
<FieldError Match="ValidityFlag.ValueMissing">You must create a username</FieldError>
```

`Match="true"` shows the error whatever the field's validity, which is useful when you decide yourself whether to show it. `FieldValidity` passes the field's validity state (its flags, its messages and its value) to its child content, for anything else you want to render from it. See [Field](/components/field).

## EditForm and DataAnnotations

Blazor's own form system plays the part that a form library plays in React. `EditForm` keeps the model and an `EditContext`, and a validator component such as `DataAnnotationsValidator` fills the context with messages. The fields work inside it.

<demo name="forms/data-annotations"></demo>

### Define the model

Describe the values and their rules with DataAnnotations attributes on a model class, and give an instance to the `EditForm`:

```razor title="Define the model"
@using System.ComponentModel.DataAnnotations

<EditForm Model="server">
    <DataAnnotationsValidator />
    ...
</EditForm>

@code {
    private readonly Server server = new();

    private sealed class Server
    {
        [Required(ErrorMessage = "This field is required.")]
        [MinLength(3, ErrorMessage = "At least 3 characters.")]
        public string? ServerName { get; set; }

        [Required(ErrorMessage = "This field is required.")]
        [Range(1, 64, ErrorMessage = "Choose between 1 and 64 instances.")]
        public double? NumOfInstances { get; set; }
    }
}
```

### Integrate components

Bind each control with `@bind-Value` (or `@bind-Checked` for a checkbox or a switch). The binding also supplies the control's `ValueExpression` (or `CheckedExpression`), so the control joins the `EditForm`'s `EditContext`: it notifies the context of each change, takes the property's name as its name, and its field turns invalid on the context's messages for that property. `FieldError` shows them while the field has no error from a `Form`; a `FieldError` with a validity flag in `Match` does not. Blazor's `ValidationMessage` and `ValidationSummary` work as well.

```razor title="Integrating a field with the EditContext"
<FieldRoot>
    <FieldLabel>Server name</FieldLabel>
    <FieldControl @bind-Value="server.ServerName" placeholder="e.g. api-server-01" />
    <FieldDescription>Must be 3 or more characters long</FieldDescription>
    <FieldError />
</FieldRoot>

<FieldRoot>
    <NumberFieldRoot @bind-Value="server.NumOfInstances">
        <FieldLabel>Number of instances</FieldLabel>
        <NumberFieldInput />
    </NumberFieldRoot>
    <FieldError />
</FieldRoot>
```

### Submitting data

Use `EditForm` in place of `Form`, as HTML does not nest forms. Its `OnValidSubmit` runs once the validator finds no message, and the values are the model's:

```razor title="Form submission handler"
<EditForm Model="server" OnValidSubmit="SubmitAsync">
    <DataAnnotationsValidator />
    ...
    <button type="submit">Launch server</button>
</EditForm>

@code {
    [Inject]
    private HttpClient Http { get; set; } = null!;

    private async Task SubmitAsync()
    {
        await Http.PostAsJsonAsync("https://api.example.com", server);
    }
}
```

### Moving the focus to the first invalid control

A `Form` moves the focus to its first invalid control when a submission fails, so a screen reader reads the control with its error. An `EditForm` leaves the focus on the submit button, and nothing announces the errors. In an interactive render mode, move the focus in `OnInvalidSubmit`, through the `Element` that every part exposes:

```razor title="Focusing the first invalid control"
<EditForm Model="server" OnInvalidSubmit="FocusFirstInvalidAsync">
    <DataAnnotationsValidator />
    <FieldRoot>
        <FieldLabel>Server name</FieldLabel>
        <FieldControl @ref="serverName" @bind-Value="server.ServerName" />
        <FieldError />
    </FieldRoot>
    <FieldRoot>
        <NumberFieldRoot @bind-Value="server.NumOfInstances">
            <FieldLabel>Number of instances</FieldLabel>
            <NumberFieldInput @ref="instances" />
        </NumberFieldRoot>
        <FieldError />
    </FieldRoot>
    <button type="submit">Launch server</button>
</EditForm>

@code {
    private FieldControl? serverName;
    private NumberFieldInput? instances;

    private async Task FocusFirstInvalidAsync(EditContext context)
    {
        // Let the messages render first, so a screen reader reads them with the control.
        await Task.Yield();

        ElementReference? invalid =
            !context.IsValid(context.Field(nameof(Server.ServerName))) ? serverName?.Element
            : !context.IsValid(context.Field(nameof(Server.NumOfInstances))) ? instances?.Element
            : null;
        if (invalid is { } element)
        {
            await element.FocusAsync();
        }
    }
}
```

### Forms in static pages

A page without an interactive render mode can receive a form as well. Give the `EditForm` a `FormName`, take the model with `[SupplyParameterFromForm]`, and set each field's `Name` to the path of its value, which starts with the name of that parameter:

```razor title="SignUpPage.razor"
@page "/sign-up"
@using System.ComponentModel.DataAnnotations

<EditForm Model="SignUp" FormName="sign-up" OnValidSubmit="Save">
    <DataAnnotationsValidator />
    <FieldRoot Name="SignUp.Email">
        <FieldLabel>Email</FieldLabel>
        <FieldControl type="email" @bind-Value="SignUp!.Email" />
        <FieldError />
    </FieldRoot>
    <Button type="submit">Sign up</Button>
</EditForm>

@code {
    [SupplyParameterFromForm]
    private SignUpModel? SignUp { get; set; }

    protected override void OnInitialized() => SignUp ??= new();

    private void Save()
    {
        // SignUp.Email holds what the user typed.
    }

    private sealed class SignUpModel
    {
        [Required(ErrorMessage = "Enter your email address.")]
        public string? Email { get; set; }
    }
}
```

Without the `Name`, the field posts as `Email`, and Blazor leaves `SignUp.Email` empty. Only the controls that are native elements, `Input` and `FieldControl`, can be edited in a static page; the others post their initial value.

The library's own `Form` renders a `<form>` without a name, so a Blazor page answers its post with 400. Post it to an endpoint of yours instead, such as one added with `app.MapPost`, through its `method` and `action` attributes.

## Managing field state yourself

When the values and the validation live in your own component, or in a validation library you call from C#, give each field the verdict you reached instead of letting it validate itself. `FieldRoot` takes it through three parameters:

- `Invalid` marks the field invalid whatever its own validation says.
- `Dirty` and `Touched` set whether the value differs from its initial value and whether the control has been touched. Leave them `null`, the default, to let the field track them.

<demo name="forms/field-state"></demo>

### Integrate components

Own the control's value with `Value` and `ValueChanged`, and show your own message with `FieldError`, matched to your verdict:

```razor title="Forwarding the field's state"
<FieldRoot Name="username" Invalid="@(usernameError is not null)">
    <FieldLabel>Username</FieldLabel>
    <FieldControl Value="@username" ValueChanged="ChangeUsername" placeholder="e.g. bob276" />
    <FieldError Match="@(usernameError is not null)">@usernameError</FieldError>
</FieldRoot>
```

### Form validation

To validate the way a native form does, run one validation for the whole form on the first submission, and after it, revalidate whenever a value changes:

```razor title="Form-level validation"
@code {
    private string username = string.Empty;
    private string? usernameError;
    private bool attempted;

    private void ChangeUsername(string? value)
    {
        username = value ?? string.Empty;
        if (attempted)
        {
            Validate();
        }
    }

    private void Validate()
    {
        usernameError = username.Length switch
        {
            0 => "Username is required.",
            < 3 => "At least 3 characters.",
            _ => null,
        };
    }
}
```

A check against an external API is ordinary C#: await it in the change handler, and set the field's error when it completes.

### Submitting data

A plain `<form>` with an `@onsubmit` handler is enough, and `Form` is not needed: `Form` blocks a submission while any field is invalid, and its callbacks never run for a blocked submission.

```razor title="Form submission handler"
<form novalidate @onsubmit="SubmitAsync">
    @* form fields *@
    <button type="submit">Submit</button>
</form>

@code {
    [Inject]
    private HttpClient Http { get; set; } = null!;

    private async Task SubmitAsync()
    {
        attempted = true;
        Validate();

        if (usernameError is null)
        {
            await Http.PostAsJsonAsync("https://api.example.com", new { username });
        }
    }
}
```
