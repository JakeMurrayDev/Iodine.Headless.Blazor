using Iodine.Headless.Blazor;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp.Consumer;

/// <summary>A validator a consumer writes against the two public validation interfaces.</summary>
public sealed class UrlValidator : ComponentBase, IFormValidator, IDisposable
{
    private IDisposable? registration;

    [CascadingParameter]
    private IFormValidationHost? Host { get; set; }

    public async ValueTask<FormValidationResult> ValidateAsync(FormValidationRequest request, CancellationToken cancellationToken)
    {
        await Task.Yield();
        FormValidationResult result = new() { IsComplete = !request.IsFieldScoped };
        if (request.Trigger is FormValidationTrigger.Submit or FormValidationTrigger.Validate && request.Values["url"] is not string { Length: > 0 })
        {
            result.Add("url", "Enter a URL");
            result.Add("url", "Shorter is better", MessageSeverity.Warning);
            result.AddFormMessage("The form has errors");
        }

        return result;
    }

    public void Dispose() => registration?.Dispose();

    protected override void OnInitialized() => registration = Host?.AddValidator(this);
}
