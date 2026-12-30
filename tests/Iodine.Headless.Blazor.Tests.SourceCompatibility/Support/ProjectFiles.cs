using System.Reflection;

namespace ConsumerApp.Support;

/// <summary>Finds the files of this project, checked in or generated, from a test run.</summary>
internal static class ProjectFiles
{
    public static string Directory => Metadata("ProjectDirectory");

    public static string RazorGenerated => Metadata("RazorGenerated");

    private static string Metadata(string key) =>
        typeof(ProjectFiles).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>().Single(attribute => attribute.Key == key).Value!;
}
