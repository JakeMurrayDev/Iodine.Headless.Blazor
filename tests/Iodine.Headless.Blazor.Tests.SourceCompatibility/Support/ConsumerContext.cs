using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;

namespace ConsumerApp.Support;

/// <summary>A consumer's application under bUnit: the library's services, an interactive renderer and browser modules that answer nothing.</summary>
internal sealed class ConsumerContext : BunitContext
{
    private const int QuietTurns = 50;

    public ConsumerContext()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        Renderer.SetRendererInfo(new RendererInfo("WebAssembly", isInteractive: true));
    }

    /// <summary>Renders a page by its name in this project, such as <c>Markup.AccordionMarkup</c>, and waits until it is done.</summary>
    /// <param name="name">The page's name below the project's root namespace.</param>
    /// <returns>The rendered page.</returns>
    public async Task<IRenderedComponent<IComponent>> RenderPageAsync(string name)
    {
        Type page = typeof(ConsumerContext).Assembly.GetType("ConsumerApp." + name, throwOnError: true)!;
        IRenderedComponent<IComponent> rendered = Render(builder =>
        {
            builder.OpenComponent(0, page);
            builder.CloseComponent();
        });

        await SettleAsync(rendered);
        return rendered;
    }

    /// <summary>Waits until a rendered page is done.</summary>
    /// <param name="rendered">The page.</param>
    /// <returns>A task that completes when the page no longer changes.</returns>
    /// <remarks>
    /// A part attaches its browser modules after the first render and may render again when they answer. That work is queued
    /// on the renderer's dispatcher, so it is done when a number of turns in a row have changed nothing.
    /// </remarks>
    public static async Task SettleAsync(IRenderedComponent<IComponent> rendered)
    {
        string markup = rendered.Markup;
        for (int quietTurns = 0; quietTurns < QuietTurns; quietTurns++)
        {
            await rendered.InvokeAsync(static () => { });
            if (rendered.Markup != markup)
            {
                markup = rendered.Markup;
                quietTurns = 0;
            }
        }
    }
}
