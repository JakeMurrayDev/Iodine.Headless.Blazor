using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor.Tests.Events;

/// <summary>L1, ADR 05 Amendments 2026-12-30: who gets a consumer's failure when the component that would dispatch it is gone.</summary>
public sealed class ConsumerTasksTests
{
    private readonly RecordingLogger logger = new();

    [Fact(DisplayName = "port: a failure the renderer refuses for a component that is gone is logged itself, not the renderer's refusal")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_failure_the_renderer_refuses_is_logged_itself()
    {
        InvalidOperationException failure = new("The save failed.");

        await ConsumerTasks.DispatchOrLogAsync(_ => throw new ArgumentException("The renderer does not have a component with ID 20."), failure, logger);

        Assert.Same(failure, Assert.Single(logger.Failures));
    }

    [Fact(DisplayName = "port: a failure the renderer takes is not logged as well")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_failure_the_renderer_takes_is_not_logged()
    {
        List<Exception> dispatched = [];
        InvalidOperationException failure = new("The save failed.");

        await ConsumerTasks.DispatchOrLogAsync(
            exception =>
            {
                dispatched.Add(exception);
                return Task.CompletedTask;
            },
            failure,
            logger);

        Assert.Same(failure, Assert.Single(dispatched));
        Assert.Empty(logger.Failures);
    }

    // The renderer of a static page throws an exception no boundary takes back at the caller, which fails the request with it.
    [Fact(DisplayName = "port: a failure the renderer throws back stays the caller's and is not logged as well")]
    [Trait("Requirement", "ADR16-8")]
    public async Task A_failure_the_renderer_throws_back_stays_the_callers()
    {
        InvalidOperationException failure = new("The save failed.");

        Exception thrown = await Assert.ThrowsAsync<InvalidOperationException>(() => ConsumerTasks.DispatchOrLogAsync(Task.FromException, failure, logger));

        Assert.Same(failure, thrown);
        Assert.Empty(logger.Failures);
    }

    private sealed class RecordingLogger : ILogger
    {
        public List<Exception> Failures { get; } = [];

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Error && exception is not null)
            {
                Failures.Add(exception);
            }
        }
    }
}
