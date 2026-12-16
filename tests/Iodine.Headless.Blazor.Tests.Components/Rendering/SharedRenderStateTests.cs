using System.Collections.Concurrent;
using Bunit;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// The parts render through buffers they share per thread. A render that throws, or that runs beside another circuit's, must
/// leave nothing of itself in another part's output.
/// </summary>
[Collection(SharedRenderStateCollection.Name)]
public sealed class SharedRenderStateTests
{
    [Theory(DisplayName = "port: a render that throws leaves nothing behind for the parts rendered after it")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("content")]
    [InlineData("render")]
    [InlineData("render function")]
    [InlineData("class function")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_render_that_throws_leaves_nothing_behind(string place)
    {
        string expected = await PrerenderAsync(AllFamilies);

        for (int i = 0; i < 10; i++)
        {
            InvalidOperationException thrown = await Assert.ThrowsAsync<InvalidOperationException>(() => PrerenderAsync(Throwing(place)));
            Assert.Equal("thrown by the consumer", thrown.Message);
        }

        Assert.Equal(expected, await PrerenderAsync(AllFamilies));
    }

    [Fact(DisplayName = "port: circuits that render at the same time do not see each other's parts")]
    [Trait("Requirement", "ADR16-11")]
    [Trait("Coverage", "release-readiness")]
    public async Task Circuits_that_render_at_the_same_time_are_separate()
    {
        // Many small parts, so the circuits are in the shared buffers most of the time; each part carries its circuit's name.
        ConcurrentBag<string> different = [];
        const int Parts = 300;

        await Parallel.ForAsync(0, 160, new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = Xunit.TestContext.Current.CancellationToken }, async (circuit, _) =>
        {
            string name = $"circuit-{circuit}";
            string actual = await PrerenderAsync(Buttons(name, Parts));
            string[] owners = [.. System.Text.RegularExpressions.Regex.Matches(actual, "data-circuit=\"([^\"]*)\"").Select(match => match.Groups[1].Value)];
            if (owners.Length != 2 * Parts || owners.Any(owner => !string.Equals(owner, name, StringComparison.Ordinal)))
            {
                different.Add($"{name}: {owners.Length} parts of {string.Join(',', owners.Distinct(StringComparer.Ordinal))}");
            }
        });

        Assert.Empty(different);
    }

    private static RenderFragment Buttons(string circuit, int count) => builder =>
    {
        for (int i = 0; i < count; i++)
        {
            builder.OpenComponent<Button>(0);
            builder.AddComponentParameter(1, "data-circuit", circuit);
            builder.AddComponentParameter(2, nameof(Button.ChildContent), (RenderFragment)(inner =>
            {
                inner.OpenComponent<Button>(0);
                inner.AddComponentParameter(1, "data-circuit", circuit);
                inner.CloseComponent();
            }));
            builder.CloseComponent();
        }
    };

    private static void AllFamilies(RenderTreeBuilder builder)
    {
        foreach ((string family, (string Name, object Value)[] parameters) in StaticContentEquivalenceTests.s_trees)
        {
            builder.OpenComponent<StaticTree>(0);
            builder.AddComponentParameter(1, nameof(StaticTree.Family), family);
            builder.AddComponentParameter(2, nameof(StaticTree.Root), parameters.ToDictionary(pair => pair.Name, pair => pair.Value, StringComparer.Ordinal));
            builder.CloseComponent();
        }
    }

    private static RenderFragment Throwing(string place) => builder =>
    {
        builder.OpenComponent<Button>(0);
        builder.AddComponentParameter(1, "data-left-behind", "yes");
        builder.AddComponentParameter(2, "onclick", EventCallback.Factory.Create(new object(), static () => { }));
        switch (place)
        {
            case "content":
                builder.AddComponentParameter(3, nameof(Button.ChildContent), (RenderFragment)(static inner =>
                {
                    inner.OpenElement(0, "left-behind");
                    throw new InvalidOperationException("thrown by the consumer");
                }));
                break;
            case "render":
                builder.AddComponentParameter(3, nameof(Button.Render), (RenderFragment)(static inner =>
                {
                    inner.OpenElement(0, "left-behind");
                    inner.AddAttribute(1, "data-left-behind", "yes");
                    throw new InvalidOperationException("thrown by the consumer");
                }));
                break;
            case "render function":
                builder.AddComponentParameter(3, nameof(Button.RenderFunction), (RenderFragment<RenderProps<ButtonState>>)(static _ => static _ => throw new InvalidOperationException("thrown by the consumer")));
                break;
            default:
                builder.AddComponentParameter(3, nameof(Button.ClassValue), (Func<ButtonState, string?>)(static _ => throw new InvalidOperationException("thrown by the consumer")));
                break;
        }

        builder.CloseComponent();
    };

    private static async Task<string> PrerenderAsync(RenderFragment content)
    {
        ServiceCollection services = new();
        services.AddLogging();
        services.AddIodineHeadlessBlazor();
        services.AddSingleton<IJSRuntime, UnusedRuntime>();
        await using ServiceProvider provider = services.BuildServiceProvider();
        await using HtmlRenderer renderer = new(provider, NullLoggerFactory.Instance);
        return await renderer.Dispatcher.InvokeAsync(async () =>
        {
            Microsoft.AspNetCore.Components.Web.HtmlRendering.HtmlRootComponent root = await renderer.RenderComponentAsync<Wrapper>(ParameterView.FromDictionary(new Dictionary<string, object?>(StringComparer.Ordinal) { [nameof(Wrapper.ChildContent)] = content }));
            return root.ToHtmlString();
        });
    }

    private sealed class Wrapper : ComponentBase
    {
        [Parameter]
        public RenderFragment? ChildContent { get; set; }

        protected override void BuildRenderTree(RenderTreeBuilder builder) => builder.AddContent(0, ChildContent);
    }

    /// <summary>Prerendering runs no script, so a call here is a mistake of the part that made it.</summary>
    private sealed class UnusedRuntime : IJSRuntime
    {
        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => throw new InvalidOperationException($"`{identifier}` was called while prerendering.");

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => throw new InvalidOperationException($"`{identifier}` was called while prerendering.");
    }
}
