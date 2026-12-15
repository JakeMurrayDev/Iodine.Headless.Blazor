namespace Iodine.Headless.Blazor.Rendering;

// ADR 16 rule 11 skips the static content between a root and the parts that show the root's data, so an object the app
// changed in place and gave the root again would reach no part: nothing the store compares differs. Blazor's own bar is that
// a component which receives such an object renders. The root announces it, and the parts whose template reads the data
// render, unless the same pass reached them from above. Announced after the root's render, so a list renders once; before
// the first after-render, which a prerender never has, at once.
/// <summary>Tells the parts that read a root's data that the root received an object the app may have changed in place.</summary>
internal sealed class ReceivedData
{
    private int announced;

    private bool live;

    /// <summary>Occurs when data was received and the render it was received in has ended.</summary>
    public event Action? Announced;

    /// <summary>Gets a counter raised each time data was received.</summary>
    public int Revision { get; private set; }

    /// <summary>Records that the root received the data again.</summary>
    public void Receive()
    {
        Revision++;
        if (!live)
        {
            Announce();
        }
    }

    /// <summary>Announces what the root received since the last announcement. Call it from the root's after-render.</summary>
    public void AfterRender()
    {
        live = true;
        Announce();
    }

    private void Announce()
    {
        if (announced != Revision)
        {
            announced = Revision;
            Announced?.Invoke();
        }
    }
}
