// The names the documentation's blocks take from the reader's own code: an icon, a model, a loading method. A block
// inherits the class named after its page when there is one (`HandbookFormsContext` for handbook/forms.md), else `Context`.
// What a reader could not guess belongs in the block itself, not here.
global using System.Net.Http.Json;
global using System.Security.Cryptography;
global using Iodine.Headless.Blazor;
global using Iodine.Headless.Blazor.Rendering;
global using Microsoft.AspNetCore.Components;
global using Microsoft.AspNetCore.Components.Web;
global using Microsoft.AspNetCore.Components.WebAssembly.Hosting;

public sealed class Program;

namespace MyApp
{
    public sealed class App : ComponentBase;
}

namespace Snippets
{
    public abstract class Context : ComponentBase
    {
        protected static readonly WebApplicationBuilder builder = WebApplication.CreateBuilder();
        protected static readonly string[] args = [];
        protected static readonly WebApplication app = builder.Build();
        protected static readonly List<Tag> tags = [];
        protected readonly ToastManager toastManager = new();
        protected bool locked;

        protected static void OnClick()
        {
        }

        protected static void OnValueChange(ValueChangeEventArgs<string> args)
        {
        }
    }

    public sealed record Tag(string Id, string Label);

    public sealed record User(string Id, string Name);

    public sealed class SignUp
    {
        public string? Email { get; set; }

        public string? Password { get; set; }

        public string? Confirm { get; set; }
    }

    public sealed record ExportStatus(int Progress);

    public sealed class CheckedIcon : ComponentBase;

    public sealed class UncheckedIcon : ComponentBase;

    public abstract class DocsGuidesBaseUiToIodineContext : Context
    {
        protected readonly PopoverHandle<string> handle = new();
    }

    public abstract class ComponentsAvatarContext : Context
    {
        protected string url = "";
        protected bool loaded;
    }

    public abstract class ComponentsComboboxContext : Context
    {
        protected static readonly User[] Users = [];
        protected static readonly string[] knownUsers = [];
        protected static readonly string[] searchResultIds = [];
        protected string? selectedUserId;
    }

    public abstract class ComponentsDialogContext : Context
    {
        protected static Task SubmitDataAsync() => Task.CompletedTask;

        protected static void DoStuff()
        {
        }
    }

    public abstract class ComponentsMenuContext : Context
    {
        protected static readonly string[] actions = [];
    }

    public abstract class ComponentsPreviewCardContext : Context
    {
        protected readonly PreviewCardHandle<string> demoPreviewCard = new();
    }

    public abstract class ComponentsProgressContext : Context
    {
        protected double? value;
    }

    public abstract class ComponentsToastContext : Context
    {
        protected readonly ToastManager anchoredToasts = new();
        protected readonly ToastManager<ExportStatus> exports = new();
        protected readonly string toastId = "";
        protected ElementReference button;

        [Inject]
        protected NavigationManager Navigation { get; set; } = null!;

        protected static Task<string> LoadAsync() => Task.FromResult("");
    }

    public abstract class ComponentsTooltipContext : Context
    {
        protected readonly TooltipHandle<string> demoTooltip = new();
    }

    public abstract class HandbookAnimationContext : Context
    {
        protected static void ResetForm()
        {
        }
    }

    public abstract class HandbookFormsContext : Context
    {
        protected static readonly string[] countries = [];
        protected readonly SignUp model = new();
        protected readonly Server server = new();
        protected string username = "";
        protected string? usernameError;
        protected bool attempted;

        protected static Task SubmitAsync(FormSubmitEventArgs args) => Task.CompletedTask;

        protected static void ChangeUsername(string? value)
        {
        }

        protected static void Validate()
        {
        }

        public sealed class Server
        {
            public string? ServerName { get; set; }

            public double? NumOfInstances { get; set; }
        }
    }

    public abstract class UtilitiesMergingAttributesContext : Context
    {
        protected readonly AttributeList ours = new();
    }
}

namespace Snippets.OverviewQuickStart
{
    public sealed class Routes : ComponentBase;
}

namespace Snippets.HandbookCsharp
{
    public static class Inbox
    {
        public static string Title { get; set; } = "";
    }

    public sealed class UserSession
    {
        public event Action? Changed;

        public string Name { get; private set; } = "";

        public void SignIn(string name)
        {
            Name = name;
            Changed?.Invoke();
        }
    }
}
