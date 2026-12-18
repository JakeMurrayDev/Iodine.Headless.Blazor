using System.Text;

namespace ConsumerApp.Support;

/// <summary>Compares text with a checked-in baseline, or writes the baseline when the environment asks for it.</summary>
internal static class Baseline
{
    /// <summary>The variable that makes a run rewrite the baselines instead of comparing: <c>UPDATE_BASELINES=1</c>.</summary>
    private const string UpdateVariable = "UPDATE_BASELINES";

    public static void Verify(string fileName, string actual)
    {
        // Never in CI: a run there compares, whatever the variable says.
        if (Environment.GetEnvironmentVariable(UpdateVariable) == "1" && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("CI")))
        {
            File.WriteAllText(PathOf(fileName), actual);
            return;
        }

        string expected = Read(fileName);
        if (expected != actual)
        {
            Assert.Fail(Describe(fileName, expected.Split('\n'), actual.Split('\n')));
        }
    }

    /// <summary>Reads a checked-in baseline, or nothing for a file that does not exist yet.</summary>
    /// <param name="fileName">The file's name below <c>Baselines/</c>.</param>
    /// <returns>The file's text with <c>\n</c> line ends.</returns>
    public static string Read(string fileName) =>
        File.Exists(PathOf(fileName)) ? File.ReadAllText(PathOf(fileName)).ReplaceLineEndings("\n") : string.Empty;

    private static string PathOf(string fileName) => Path.Combine(ProjectFiles.Directory, "Baselines", fileName);

    private static string Describe(string fileName, string[] expected, string[] actual)
    {
        StringBuilder message = new();
        int first = expected.Zip(actual).TakeWhile(pair => pair.First == pair.Second).Count();
        message.AppendLine($"Baselines/{fileName} no longer describes the library from line {first + 1} on:");
        foreach (string line in expected.Except(actual).Take(20))
        {
            message.AppendLine("- " + line);
        }

        foreach (string line in actual.Except(expected).Take(20))
        {
            message.AppendLine("+ " + line);
        }

        message.AppendLine("A removed or changed line can break a consumer (CONTEXT.md says which lines 1.x promises). For an intended change, run the tests with UPDATE_BASELINES=1 and review the diff.");
        return message.ToString();
    }
}
