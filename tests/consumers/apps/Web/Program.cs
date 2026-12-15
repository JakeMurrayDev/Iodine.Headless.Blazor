using Web.Components;

var builder = WebApplication.CreateBuilder(args);

// The server project registers the services too: it renders the parts itself under Server, static rendering and the
// prerendering of WebAssembly and Auto. The misconfiguration test starts this application without the registration.
if (!builder.Configuration.GetValue<bool>("WithoutIodineOnTheServer"))
{
    builder.Services.AddIodineHeadlessBlazor();
}

builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents()
    .AddInteractiveWebAssemblyComponents();

var app = builder.Build();

// The application under a base path (PathBase=/app), as behind a reverse proxy that keeps the prefix.
if (app.Configuration["PathBase"] is { Length: > 0 } pathBase)
{
    app.UsePathBase(pathBase);
    app.UseRouting();
}

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error", createScopeForErrors: true);
}

app.UseStatusCodePagesWithReExecute("/not-found", createScopeForStatusCodePages: true);
app.UseAntiforgery();

app.MapStaticAssets();
app.MapRazorComponents<App>()
    .AddInteractiveServerRenderMode()
    .AddInteractiveWebAssemblyRenderMode()
    .AddAdditionalAssemblies(typeof(Web.Client._Imports).Assembly);

app.Run();
