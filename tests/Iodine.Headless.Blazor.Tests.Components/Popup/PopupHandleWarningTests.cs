using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// PSH-EDGE-02's warnings while no root ever used the handle (issue 555; the owner's decision of 2026-12-19: always warn).
/// A handle has no logger of its own. It writes through the logger of the root it last attached to, else through that of a
/// trigger that uses it, else to the console. Base UI warns in each case.
/// </summary>
public sealed class PopupHandleWarningTests : IDisposable
{
    private readonly PopupTestContext test = new();
    private readonly CapturingLoggerProvider logs = new();

    public PopupHandleWarningTests()
    {
        test.Context.Services.AddLogging(builder => builder.AddProvider(logs));
    }

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    public static TheoryData<string> Families => ["Popover", "Menu", "Tooltip", "PreviewCard", "Dialog", "AlertDialog", "Drawer"];

    [Theory(DisplayName = "port: a handle that no root ever used warns through the logger of its $family trigger")]
    [MemberData(nameof(Families))]
    [Trait("Requirement", "PSH-EDGE-02")]
    public async Task A_handle_that_no_root_ever_used_warns_through_the_logger_of_its_trigger(string family)
    {
        (PopupHandle<NoPayload> handle, Type trigger, string name) = family switch
        {
            "Popover" => ((PopupHandle<NoPayload>)new PopoverHandle<NoPayload>(), typeof(PopoverTrigger<NoPayload>), "Popover"),
            "Menu" => (new MenuHandle<NoPayload>(), typeof(MenuTrigger<NoPayload>), "Menu"),
            "Tooltip" => (new TooltipHandle<NoPayload>(), typeof(TooltipTrigger<NoPayload>), "Tooltip"),
            "PreviewCard" => (new PreviewCardHandle<NoPayload>(), typeof(PreviewCardTrigger<NoPayload>), "PreviewCard"),
            "Dialog" => (new DialogHandle<NoPayload>(), typeof(DialogTrigger<NoPayload>), "Dialog"),
            "AlertDialog" => (new AlertDialogHandle<NoPayload>(), typeof(AlertDialogTrigger<NoPayload>), "Dialog"),
            _ => (new DrawerHandle<NoPayload>(), typeof(DrawerTrigger<NoPayload>), "Dialog"),
        };

        IRenderedComponent<PopupTestHost> cut = test.Render((builder, _) =>
        {
            builder.OpenComponent(0, trigger);
            builder.AddComponentParameter(1, "Handle", handle);
            builder.AddAttribute(2, "id", "trigger-1");
            builder.CloseComponent();
        });
        cut.WaitForElement("#trigger-1");

        await cut.InvokeAsync(() => handle.OpenAsync("trigger-1"));
        await cut.InvokeAsync(handle.CloseAsync);

        Assert.False(handle.IsOpen);
        Assert.Equal(
            [
                $"Iodine: `{name}Handle.OpenAsync()` was called while no root using this handle is mounted. The call was ignored; mount a root with this handle before opening it imperatively.",
                $"Iodine: `{name}Handle.CloseAsync()` was called while no root using this handle is mounted. The call was ignored.",
            ],
            logs.Messages.Where(message => message.Contains("no root using this handle is mounted", StringComparison.Ordinal)));
    }

    [Fact(DisplayName = "port: a Dialog handle that no root ever used warns of openWithPayload() through its trigger's logger")]
    [Trait("Requirement", "PSH-EDGE-02")]
    [Trait("Requirement", "PSH-API-03")]
    public async Task A_Dialog_handle_that_no_root_ever_used_warns_of_openWithPayload_through_its_triggers_logger()
    {
        DialogHandle<int> handle = new();
        IRenderedComponent<PopupTestHost> cut = test.Render((builder, _) =>
        {
            builder.OpenComponent<DialogTrigger<int>>(0);
            builder.AddComponentParameter(1, nameof(DialogTrigger<int>.Handle), handle);
            builder.AddAttribute(2, "id", "trigger-1");
            builder.CloseComponent();
        });
        cut.WaitForElement("#trigger-1");

        await cut.InvokeAsync(() => handle.OpenWithPayloadAsync(8));

        Assert.False(handle.IsOpen);
        Assert.Equal(
            ["Iodine: `DialogHandle.OpenWithPayloadAsync()` was called while no root using this handle is mounted. The call and its payload were ignored; mount a root with this handle before opening it imperatively."],
            logs.Messages.Where(message => message.Contains("no root using this handle is mounted", StringComparison.Ordinal)));
    }

    internal sealed class CapturingLoggerProvider : ILoggerProvider
    {
        private readonly List<string> messages = [];

        public IReadOnlyList<string> Messages
        {
            get
            {
                lock (messages)
                {
                    return [.. messages];
                }
            }
        }

        public ILogger CreateLogger(string categoryName) => new Logger(this);

        public void Dispose()
        {
        }

        private sealed class Logger(CapturingLoggerProvider provider) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state)
                where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            {
                lock (provider.messages)
                {
                    provider.messages.Add(formatter(state, exception));
                }
            }
        }
    }
}
