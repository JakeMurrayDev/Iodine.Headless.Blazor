using System.Reflection;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Tests;

/// <summary>
/// The props Base UI's reference marks as required (`prop*` in docs/src/app/(docs)/react/components/*/types.md) are
/// <c>[EditorRequired]</c>, so leaving one out is a build diagnostic. Adding the attribute after 1.0.0 would break the
/// build of a consumer who treats warnings as errors (the 1.x contract, release-readiness work 2026-12-15).
/// </summary>
public sealed class RequiredParameterTests
{
    [Theory(DisplayName = "port: a prop Base UI marks as required is an editor-required parameter")]
    [InlineData(typeof(AutocompleteCollection<string>), nameof(AutocompleteCollection<string>.ItemContent))]
    [InlineData(typeof(ComboboxCollection<string>), nameof(ComboboxCollection<string>.ItemContent))]
    [InlineData(typeof(ContextMenuRadioItem<string>), nameof(ContextMenuRadioItem<string>.Value))]
    [InlineData(typeof(MenuRadioItem<string>), nameof(MenuRadioItem<string>.Value))]
    [Trait("Requirement", "MNU-API-47")]
    public void A_required_prop_is_editor_required(Type part, string parameter) => AssertEditorRequired(part, parameter);

    // Required in 1.0.0-rc.2 already: these titles hold the attribute, so they pass on the base the red check builds.
    [Theory(DisplayName = "port: a prop Base UI marks as required stays an editor-required parameter")]
    [InlineData(typeof(FieldValidity), nameof(FieldValidity.ChildContent))]
    [InlineData(typeof(MeterRoot), nameof(MeterRoot.Value))]
    [InlineData(typeof(OtpFieldRoot), nameof(OtpFieldRoot.Length))]
    [InlineData(typeof(ProgressRoot), nameof(ProgressRoot.Value))]
    [InlineData(typeof(RadioRoot<string>), nameof(RadioRoot<string>.Value))]
    [InlineData(typeof(TabsPanel<string>), nameof(TabsPanel<string>.Value))]
    [InlineData(typeof(TabsTab<string>), nameof(TabsTab<string>.Value))]
    [InlineData(typeof(ToastPositioner<string>), nameof(ToastPositioner<string>.Toast))]
    [InlineData(typeof(ToastRoot<string>), nameof(ToastRoot<string>.Toast))]
    [Trait("Coverage", "release-1.0.0")]
    public void A_required_prop_stays_editor_required(Type part, string parameter) => AssertEditorRequired(part, parameter);

    private static void AssertEditorRequired(Type part, string parameter)
    {
        PropertyInfo property = part.GetProperty(parameter)!;

        Assert.NotNull(property.GetCustomAttribute<ParameterAttribute>());
        Assert.NotNull(property.GetCustomAttribute<EditorRequiredAttribute>());
    }
}
