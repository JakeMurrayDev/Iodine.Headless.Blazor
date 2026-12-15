using Bunit;
using ConsumerApp.Support;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp;

/// <summary>Renders every file in <c>Consumer/</c>, so a parameter whose value is no longer accepted fails here and not in an application.</summary>
public sealed class ConsumerRenderTests
{
    [Theory]
    [MemberData(nameof(ParameterBindingTests.Consumers), MemberType = typeof(ParameterBindingTests))]
    public async Task A_consumer_renders(string consumer)
    {
        await using ConsumerContext context = new();

        Assert.NotEmpty((await context.RenderPageAsync("Consumer." + consumer)).FindComponents<IComponent>());
    }

    // A state record grows by properties in its body (a positional parameter would change its constructor), so the
    // generator a consumer gets must project those too.
    [Fact]
    public async Task A_state_property_in_the_record_body_is_rendered()
    {
        await using ConsumerContext context = new();

        IRenderedComponent<IComponent> page = await context.RenderPageAsync("Consumer.RenderElementConsumer");

        Assert.Contains("data-active=\"\" data-count=\"many\" data-tone=\"warm\"", page.Markup, StringComparison.Ordinal);
    }
}
