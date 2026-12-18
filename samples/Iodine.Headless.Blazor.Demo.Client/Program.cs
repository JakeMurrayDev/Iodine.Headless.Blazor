using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using Microsoft.Extensions.DependencyInjection;

var builder = WebAssemblyHostBuilder.CreateDefault(args);

// The library's services, registered in both Program.cs files: the browser runs the WebAssembly pages the server prerendered.
builder.Services.AddIodineHeadlessBlazor();

await builder.Build().RunAsync();
