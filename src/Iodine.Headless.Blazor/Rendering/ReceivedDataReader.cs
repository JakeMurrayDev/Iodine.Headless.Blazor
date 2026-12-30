namespace Iodine.Headless.Blazor.Rendering;

/// <summary>A part's side of <see cref="ReceivedData"/>: renders the part when its last render read older data.</summary>
internal sealed class ReceivedDataReader : IDisposable
{
    private readonly ReceivedData data;

    private readonly Action requestRender;

    private int read;

    private bool reads;

    /// <summary>Initializes a new instance of the <see cref="ReceivedDataReader"/> class.</summary>
    /// <param name="data">The root's data.</param>
    /// <param name="requestRender">Asks the part to render.</param>
    public ReceivedDataReader(ReceivedData data, Action requestRender)
    {
        this.data = data;
        this.requestRender = requestRender;
        data.Announced += OnAnnounced;
    }

    /// <inheritdoc />
    public void Dispose() => data.Announced -= OnAnnounced;

    /// <summary>Records what the part's current render reads.</summary>
    /// <param name="reads">Whether the render gives the data to a template of the app.</param>
    public void Rendered(bool reads)
    {
        this.reads = reads;
        read = data.Revision;
    }

    private void OnAnnounced()
    {
        if (reads && read != data.Revision)
        {
            requestRender();
        }
    }
}
