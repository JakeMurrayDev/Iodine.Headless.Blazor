namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// The console fallback of PSH-EDGE-02's warnings: a handle that nothing on the page uses has no logger at all. The class
/// redirects the process's standard error, so it runs alone, after the parallel collections.
/// </summary>
[Collection(ConsoleOutputCollection.Name)]
public sealed class PopupHandleConsoleWarningTests
{
    [Fact(DisplayName = "port: a handle that nothing on the page uses writes its warnings to the console while development warnings are on")]
    [Trait("Requirement", "PSH-EDGE-02")]
    public async Task A_handle_that_nothing_on_the_page_uses_writes_its_warnings_to_the_console()
    {
        PopoverHandle<NoPayload> handle = new();
        DialogHandle<int> dialog = new();
        TextWriter original = Console.Error;
        using StringWriter error = new();
        Console.SetError(error);
        try
        {
            await handle.OpenAsync();
            await handle.CloseAsync();
            await dialog.OpenWithPayloadAsync(8);
        }
        finally
        {
            Console.SetError(original);
        }

        Assert.Equal(
            [
                "Iodine: `PopoverHandle.OpenAsync()` was called while no root using this handle is mounted. The call was ignored; mount a root with this handle before opening it imperatively.",
                "Iodine: `PopoverHandle.CloseAsync()` was called while no root using this handle is mounted. The call was ignored.",
                "Iodine: `DialogHandle.OpenWithPayloadAsync()` was called while no root using this handle is mounted. The call and its payload were ignored; mount a root with this handle before opening it imperatively.",
            ],
            error.ToString().Split(Environment.NewLine, StringSplitOptions.RemoveEmptyEntries));
    }

    [Fact(DisplayName = "port: a handle that nothing on the page uses writes nothing to the console while development warnings are off")]
    [Trait("Requirement", "PSH-EDGE-02")]
    public async Task A_handle_that_nothing_on_the_page_uses_writes_nothing_to_the_console_while_development_warnings_are_off()
    {
        PopoverHandle<NoPayload> handle = new();
        TextWriter original = Console.Error;
        using StringWriter error = new();
        AppContext.SetSwitch("Iodine.Headless.Blazor.DevelopmentWarnings", false);
        Console.SetError(error);
        try
        {
            await handle.OpenAsync();
            await handle.CloseAsync();
        }
        finally
        {
            Console.SetError(original);
            DevelopmentWarningsSwitch.TurnOn();
        }

        Assert.Equal(string.Empty, error.ToString());
    }
}
