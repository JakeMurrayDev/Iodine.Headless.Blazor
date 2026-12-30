// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  affectedFiles,
  classify,
  csharpCode,
  declaredTypes,
  familyFolderName,
  fixtureCatalog,
  formatOutputs,
  quotedFixtures,
  razorCode,
  readRepository,
  referencedNames,
  sourceGraph,
  specOwner,
} from './classify-paths.mjs';

// ADR 11 section 1: which L4 specs a pull request runs. The family list is the stems of docs/components/*.md and the
// spec list is the files of tests/browser at the PR's head; both are inputs so the rule is testable without a checkout.
const families = ['tabs', 'alert-dialog', 'checkbox', 'checkbox-group', 'button', 'otp-field'];
const specFiles = [
  'tests/browser/alert-dialog.spec.ts',
  'tests/browser/checkbox-group.spec.ts',
  'tests/browser/checkbox.spec.ts',
  'tests/browser/harness.spec.ts',
  'tests/browser/smoke.spec.ts',
  'tests/browser/tabs.indicator.spec.ts',
  'tests/browser/tabs.spec.ts',
];

const run = (changed, extra = {}) => classify({ changed, labels: [], event: 'pull_request', families, specFiles, ...extra });

describe('family folder names', () => {
  it('turns a document stem into the PascalCase folder of ADR 08', () => {
    expect(familyFolderName('tabs')).toBe('Tabs');
    expect(familyFolderName('alert-dialog')).toBe('AlertDialog');
    expect(familyFolderName('otp-field')).toBe('OtpField');
  });
});

describe('scoped L4', () => {
  it('a change confined to one family folder runs that family\'s specs in both modes', () => {
    const result = run(['src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs', 'src/Iodine.Headless.Blazor/Tabs/TabsList.cs']);
    expect(result.l4).toBe('scoped');
    expect(result.families).toEqual(['tabs']);
    expect(result.specs).toEqual(['tests/browser/tabs.indicator.spec.ts', 'tests/browser/tabs.spec.ts']);
    expect(result.runL4).toBe(true);
  });

  it('a change confined to one family\'s spec files runs those specs', () => {
    const result = run(['tests/browser/alert-dialog.spec.ts']);
    expect(result.l4).toBe('scoped');
    expect(result.families).toEqual(['alert-dialog']);
    expect(result.specs).toEqual(['tests/browser/alert-dialog.spec.ts']);
  });

  it('matches a spec to its family by the name before the first dot, so checkbox does not claim checkbox-group', () => {
    expect(run(['tests/browser/checkbox.spec.ts']).specs).toEqual(['tests/browser/checkbox.spec.ts']);
    expect(run(['src/Iodine.Headless.Blazor/CheckboxGroup/CheckboxGroupRoot.cs']).specs).toEqual(['tests/browser/checkbox-group.spec.ts']);
  });

  // Audit 2026-12-01 (F1): a spec whose name joins the family to the rest with `-` (select-nav.spec.ts,
  // menu-figures.spec.ts, button-behavior.spec.ts) belonged to no family, so a family change never ran it.
  it('matches a spec to the longest family name that its file name starts with, followed by a dot or a hyphen', () => {
    const withSelect = {
      families: [...families, 'select', 'menu', 'menubar', 'toggle', 'toggle-group'],
      specFiles: [
        ...specFiles,
        'tests/browser/select.spec.ts',
        'tests/browser/select-nav.spec.ts',
        'tests/browser/select-form.spec.ts',
        'tests/browser/menu-figures.spec.ts',
        'tests/browser/menubar.spec.ts',
        'tests/browser/button-behavior.spec.ts',
        'tests/browser/toggle-group.spec.ts',
        'tests/browser/scroll-lock.spec.ts',
      ],
    };
    expect(run(['src/Iodine.Headless.Blazor/Select/SelectRoot.cs'], withSelect).specs).toEqual([
      'tests/browser/select-form.spec.ts',
      'tests/browser/select-nav.spec.ts',
      'tests/browser/select.spec.ts',
    ]);
    expect(run(['tests/browser/select-nav.spec.ts'], withSelect)).toMatchObject({ l4: 'scoped', families: ['select'] });
    expect(run(['src/Iodine.Headless.Blazor/Menubar/Menubar.cs'], withSelect).specs).toEqual(['tests/browser/menubar.spec.ts']);
    expect(run(['tests/browser/menu-figures.spec.ts'], withSelect).families).toEqual(['menu']);
    expect(run(['tests/browser/button-behavior.spec.ts'], withSelect).families).toEqual(['button']);
    expect(run(['tests/browser/toggle-group.spec.ts'], withSelect).families).toEqual(['toggle-group']);
    // A hyphenated name that starts with no family stays a harness spec.
    expect(run(['tests/browser/scroll-lock.spec.ts'], withSelect)).toMatchObject({ families: [], specs: ['tests/browser/scroll-lock.spec.ts'] });
  });

  it('several families run all of their specs', () => {
    const result = run(['src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs', 'src/Iodine.Headless.Blazor/AlertDialog/AlertDialogRoot.cs']);
    expect(result.l4).toBe('scoped');
    expect(result.families).toEqual(['alert-dialog', 'tabs']);
    expect(result.specs).toEqual(['tests/browser/alert-dialog.spec.ts', 'tests/browser/tabs.indicator.spec.ts', 'tests/browser/tabs.spec.ts']);
  });

  it('a harness spec runs by itself', () => {
    const result = run(['tests/browser/harness.spec.ts']);
    expect(result.l4).toBe('scoped');
    expect(result.families).toEqual([]);
    expect(result.specs).toEqual(['tests/browser/harness.spec.ts']);
  });

  it('a family with no spec yet is scoped and has nothing to run', () => {
    const result = run(['src/Iodine.Headless.Blazor/Button/Button.cs']);
    expect(result.l4).toBe('scoped');
    expect(result.specs).toEqual([]);
    expect(result.runL4).toBe(false);
  });

  it('files that cannot change a browser result do not widen a family change', () => {
    const result = run([
      'src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs',
      'tests/Iodine.Headless.Blazor.Tests/Tabs/TabsRootTests.cs',
      'tests/Iodine.Headless.Blazor.Tests.Components/Tabs/TabsRootRenderTests.cs',
      'src/Iodine.Headless.Blazor/Tabs/CONTEXT.md',
    ]);
    expect(result.l4).toBe('scoped');
    expect(result.families).toEqual(['tabs']);
  });
});

// A family's dependents share its scoped run (ADR 11 Amendments 2026-10-29, the dependents rule; since 2026-12-01, audit
// F1, derived from the head's sources instead of a hand-kept list): a change to a file whose types another family's files
// use, directly or through other files, also runs that family's specs. The dependence runs one way.
describe('dependent families', () => {
  /** A library file at `path` that declares `declares` and uses `uses`, as the repository writes one. */
  const file = (path, declares, uses = []) => [
    `src/Iodine.Headless.Blazor/${path}`,
    ['namespace Iodine.Headless.Blazor;', '', `public sealed class ${declares}`, '{', ...uses.map((type, index) => `    private readonly ${type} field${index} = new();`), '}', ''].join('\n'),
  ];

  // Settled by the orchestrator 2026-10-27 (M4 track 9): AlertDialog's parts are sealed shells over the behaviours in
  // Dialog/, so a change there also runs the AlertDialog specs; the dependence runs one way.
  it('a change under the Dialog folder also runs the AlertDialog specs, and not the other way round', () => {
    const withDialog = {
      families: [...families, 'dialog'],
      specFiles: [...specFiles, 'tests/browser/dialog.spec.ts'],
      graph: sourceGraph([file('Dialog/DialogPopupBehavior.cs', 'DialogPopupBehavior'), file('AlertDialog/AlertDialogPopup.cs', 'AlertDialogPopup', ['DialogPopupBehavior'])]),
    };
    const shared = run(['src/Iodine.Headless.Blazor/Dialog/DialogPopupBehavior.cs'], withDialog);
    expect(shared.l4).toBe('scoped');
    expect(shared.families).toEqual(['alert-dialog', 'dialog']);
    expect(shared.specs).toEqual(['tests/browser/alert-dialog.spec.ts', 'tests/browser/dialog.spec.ts']);

    expect(run(['src/Iodine.Headless.Blazor/AlertDialog/AlertDialogPopup.cs'], withDialog).specs).toEqual(['tests/browser/alert-dialog.spec.ts']);
    expect(run(['tests/browser/dialog.spec.ts'], withDialog).specs).toEqual(['tests/browser/dialog.spec.ts']);
  });

  // ContextMenu (M5 track 7, issue 194) and Menubar (M5 track 8, issue 195) are built on Menu's behaviours.
  it('a change under the Menu folder also runs the ContextMenu and Menubar specs, and not the other way round', () => {
    const withMenu = {
      families: [...families, 'menu', 'context-menu', 'menubar'],
      specFiles: [...specFiles, 'tests/browser/menu.root.spec.ts', 'tests/browser/menu-figures.spec.ts', 'tests/browser/context-menu.spec.ts', 'tests/browser/menubar.spec.ts'],
      graph: sourceGraph([
        file('Menu/MenuTriggerBehavior.cs', 'MenuTriggerBehavior'),
        file('ContextMenu/ContextMenuTrigger.cs', 'ContextMenuTrigger', ['MenuTriggerBehavior']),
        file('Menubar/Menubar.cs', 'Menubar', ['MenuTriggerBehavior']),
      ]),
    };
    const shared = run(['src/Iodine.Headless.Blazor/Menu/MenuTriggerBehavior.cs'], withMenu);
    expect(shared.families).toEqual(['context-menu', 'menu', 'menubar']);
    expect(shared.specs).toEqual([
      'tests/browser/context-menu.spec.ts',
      'tests/browser/menu-figures.spec.ts',
      'tests/browser/menu.root.spec.ts',
      'tests/browser/menubar.spec.ts',
    ]);

    expect(run(['src/Iodine.Headless.Blazor/ContextMenu/ContextMenuTrigger.cs'], withMenu).specs).toEqual(['tests/browser/context-menu.spec.ts']);
    expect(run(['src/Iodine.Headless.Blazor/Menubar/Menubar.cs'], withMenu).specs).toEqual(['tests/browser/menubar.spec.ts']);
  });

  // Audit F1: the dependence is followed through files in shared folders and through further families, so a change to
  // a behaviour reaches every family built on a family built on it.
  it('follows the use through shared folders and through further families', () => {
    const graph = sourceGraph([
      file('Button/ButtonBehavior.cs', 'ButtonBehavior'),
      file('Interop/ButtonOptions.cs', 'ButtonOptions', ['ButtonBehavior']),
      file('Tabs/TabsTab.cs', 'TabsTab', ['ButtonOptions']),
      file('Checkbox/CheckboxRoot.cs', 'CheckboxRoot', ['ButtonBehavior']),
      file('CheckboxGroup/CheckboxGroupContext.cs', 'CheckboxGroupContext', ['CheckboxRoot']),
      file('Button/Button.cs', 'Button'),
    ]);
    const result = run(['src/Iodine.Headless.Blazor/Button/ButtonBehavior.cs'], { graph });
    expect(result.l4).toBe('scoped');
    expect(result.families).toEqual(['button', 'checkbox', 'checkbox-group', 'tabs']);
    expect(result.specs).toEqual([
      'tests/browser/checkbox-group.spec.ts',
      'tests/browser/checkbox.spec.ts',
      'tests/browser/tabs.indicator.spec.ts',
      'tests/browser/tabs.spec.ts',
    ]);
    expect(result.reasons).toContain('of which built on the changed files: checkbox, checkbox-group, tabs');
    // A file of the same folder that nobody uses scopes to its own family.
    expect(run(['src/Iodine.Headless.Blazor/Button/Button.cs'], { graph }).families).toEqual(['button']);
  });

  it('a spec whose fixtures use a changed file runs, though its family is not built on it', () => {
    const graph = sourceGraph([file('Checkbox/CheckboxRoot.cs', 'CheckboxRoot')]);
    const specSources = new Map([['tests/browser/tabs.spec.ts', new Set(['src/Iodine.Headless.Blazor/Checkbox/CheckboxRoot.cs'])]]);
    const result = run(['src/Iodine.Headless.Blazor/Checkbox/CheckboxRoot.cs'], { graph, specSources });
    expect(result.families).toEqual(['checkbox']);
    expect(result.specs).toEqual(['tests/browser/checkbox.spec.ts', 'tests/browser/tabs.spec.ts']);
    expect(result.reasons).toContain('specs whose fixtures use the changed files: tabs.spec.ts');
  });
});

describe('full L4', () => {
  it.each([
    'src/Iodine.Headless.Blazor/Rendering/PartBase.cs',
    'src/Iodine.Headless.Blazor/Store/Store.cs',
    'src/Iodine.Headless.Blazor/Events/ChangeEventDetails.cs',
    'src/Iodine.Headless.Blazor/Interop/TwinBase.cs',
    'src/Iodine.Headless.Blazor/js/twin.ts',
    'src/Iodine.Headless.Blazor/Iodine.Headless.Blazor.csproj',
    'src/Iodine.Headless.Blazor.Generators/PartStateGenerator.cs',
    'tests/Iodine.Headless.Blazor.Fixtures/Program.cs',
    'tests/Iodine.Headless.Blazor.Fixtures.Client/FixtureCatalog.cs',
    'tests/browser/helpers/navigation.ts',
    'tests/browser/wasm-warmup.setup.ts',
    'playwright.config.ts',
    'package.json',
    'package-lock.json',
    'global.json',
    'Directory.Build.props',
    'Directory.Packages.props',
    '.editorconfig',
    '.github/workflows/ci.yml',
    '.github/actions/browser-tests/action.yml',
  ])('a shared path forces it: %s', (path) => {
    const result = run([path]);
    expect(result.l4).toBe('full');
    expect(result.specs).toEqual([]);
    expect(result.runL4).toBe(true);
  });

  it('a path nobody classified forces it, so a new folder is never silently skipped', () => {
    expect(run(['src/Iodine.Headless.Blazor/Frobnicate/Frob.cs']).l4).toBe('full');
  });

  it('a family folder and a shared folder together are full L4 (the synthetic pull request of issue 22)', () => {
    const result = run(['src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs', 'src/Iodine.Headless.Blazor/Rendering/PartBase.cs']);
    expect(result.l4).toBe('full');
    expect(result.runL4).toBe(true);
  });

  it('a family spec and a shared helper together are full L4', () => {
    expect(run(['tests/browser/tabs.spec.ts', 'tests/browser/helpers/test.ts']).l4).toBe('full');
  });

  it('the full-l4 label forces it, even on a documents-only change', () => {
    const result = run(['docs/README.md'], { labels: ['full-l4'] });
    expect(result.l4).toBe('full');
    expect(result.docs).toBe(true);
    expect(result.code).toBe(false);
  });

  it('other labels change nothing', () => {
    expect(run(['docs/README.md'], { labels: ['verification', 'track'] }).l4).toBe('none');
  });

  it('a push to main runs everything, whatever changed', () => {
    const result = run(['docs/README.md'], { event: 'push' });
    expect(result.l4).toBe('full');
    expect(result).toMatchObject({ docs: true, code: true, site: true });
  });

  it('a push to main runs every job even when the diff is unavailable (a new branch has no earlier commit)', () => {
    expect(run([], { event: 'push' })).toMatchObject({ docs: true, code: true, l4: 'full', runL4: true });
  });
});

describe('no L4', () => {
  it('a documents-only change runs only docs-lint', () => {
    const result = run(['docs/components/tabs.md', 'docs/decisions/11-continuous-integration.md']);
    expect(result).toMatchObject({ docs: true, code: false, l4: 'none', runL4: false, specs: [] });
  });

  it('a change confined to the L1, L2 and generator test projects needs no browser run', () => {
    const result = run([
      'tests/Iodine.Headless.Blazor.Tests/Store/StoreTests.cs',
      'tests/Iodine.Headless.Blazor.Tests.Components/Rendering/RenderPipelineTests.cs',
      'tests/Iodine.Headless.Blazor.Tests.SourceCompatibility/Consumer/TabsConsumer.razor',
      'tests/Iodine.Headless.Blazor.Tests.Generators/PartState/PartStateGeneratorTests.cs',
    ]);
    expect(result).toMatchObject({ docs: false, code: true, l4: 'none', runL4: false });
  });

  it('a change confined to samples/ runs build-and-test, which builds the sample application, and needs no browser run', () => {
    const result = run([
      'samples/Iodine.Headless.Blazor.Demo/Program.cs',
      'samples/Iodine.Headless.Blazor.Demo.Client/Demos/MeterDemo.razor.css',
      'samples/README.md',
    ]);
    expect(result).toMatchObject({ docs: false, code: true, l4: 'none', runL4: false });
  });

  it('samples/ next to a family change leaves the scope at that family', () => {
    const result = run(['samples/Iodine.Headless.Blazor.Demo.Client/Demos/ButtonDemo.razor', 'src/Iodine.Headless.Blazor/Button/Button.cs']);
    expect(result).toMatchObject({ code: true, l4: 'scoped', families: ['button'] });
  });

  it('a Markdown file outside docs/ still counts as code for build-and-test but not for L4', () => {
    expect(run(['README.md'])).toMatchObject({ docs: false, code: true, l4: 'none' });
  });

  it('an empty change set has nothing to run', () => {
    expect(run([])).toMatchObject({ docs: false, code: false, l4: 'none', runL4: false });
  });

  it('a change confined to site/ runs build-and-test and the site job, and needs no browser run', () => {
    const result = run(['site/content/components/switch.md', 'site/Iodine.Headless.Blazor.Site/Program.cs']);
    expect(result).toMatchObject({ docs: false, code: true, site: true, l4: 'none', runL4: false });
  });

  it('the site job runs for what the site is built from, and for nothing else', () => {
    expect(run(['docs/guides/base-ui-to-iodine.md'])).toMatchObject({ docs: true, code: false, site: true });
    expect(run(['Directory.Packages.props']).site).toBe(true);
    expect(run(['src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs']).site).toBe(true);
    expect(run(['README.md']).site).toBe(true);
    expect(run(['docs/components/tabs.md']).site).toBe(false);
    expect(run(['samples/README.md']).site).toBe(false);
    expect(run(['tests/browser/tabs.spec.ts']).site).toBe(false);
  });

  it('the consumers job runs for what the package is made from and for its own tests, and for nothing else', () => {
    expect(run(['tests/consumers/run.mjs', 'tests/consumers/apps/Web/Program.cs'])).toMatchObject({ code: true, consumers: true, l4: 'none', runL4: false });
    for (const path of ['src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs', 'src/Iodine.Headless.Blazor.Generators/PartStateGenerator.cs', 'Directory.Build.props', 'global.json', '.node-version', 'LICENSE', 'docs/guides/base-ui-to-iodine.md', '.github/scripts/assert-package.mjs', '.github/actions/setup/action.yml', '.github/workflows/ci.yml']) {
      expect(run([path]).consumers, path).toBe(true);
    }
    for (const path of ['docs/components/tabs.md', 'samples/README.md', 'site/content/index.md', 'tests/browser/tabs.spec.ts']) {
      expect(run([path]).consumers, path).toBe(false);
    }
    expect(run([], { event: 'push' }).consumers).toBe(true);
  });

  it('documents and a family change together run docs-lint and the family\'s specs', () => {
    const result = run(['docs/components/tabs.md', 'src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs']);
    expect(result).toMatchObject({ docs: true, code: true, l4: 'scoped', families: ['tabs'] });
  });
});

// The source graph's lexical reading (audit 2026-12-01, F1). It may over-approximate, never under-approximate a type
// named in code: these titles pin what counts as a use and what does not.
describe('the source graph', () => {
  const segments = new Set(['Iodine', 'Headless', 'Blazor', 'Interop', 'global']);
  const uses = (code) => [...referencedNames(csharpCode(code), segments)].sort();

  it('names a spec\'s family by the longest stem followed by a dot or a hyphen', () => {
    const stems = ['menu', 'menubar', 'checkbox', 'checkbox-group', 'select', 'context-menu'];
    expect(specOwner('select-nav.spec.ts', stems)).toBe('select');
    expect(specOwner('menu.filter.spec.ts', stems)).toBe('menu');
    expect(specOwner('menubar.spec.ts', stems)).toBe('menubar');
    expect(specOwner('checkbox-group.spec.ts', stems)).toBe('checkbox-group');
    expect(specOwner('context-menu.relaxations.spec.ts', stems)).toBe('context-menu');
    expect(specOwner('selection.spec.ts', stems)).toBeUndefined();
    expect(specOwner('harness.spec.ts', stems)).toBeUndefined();
  });

  it('drops comments and the text of strings and characters, and keeps the code of interpolation holes', () => {
    const code = csharpCode(
      [
        '// Toggle in a line comment',
        '/// <see cref="Toggle"/>',
        'var a = "http://Toggle"; Use(Input.Value); /* Form */',
        'var b = $"{Select.Label} and {{Form}}"; var c = @"C:\\Form\\""Menu""";',
        'var d = \'"\'; Use(Dialog.Open); var e = $@"{Popover.Kind}";',
        'var f = $"""raw {Tabs.Value} "quoted" """; var g = """Slider""";',
      ].join('\n'),
    );
    expect(code).not.toMatch(/Toggle|Form|Menu|Slider/);
    for (const name of ['Input', 'Select', 'Dialog', 'Popover', 'Tabs']) expect(code).toContain(name);
  });

  it('reads the top-level types and delegates a file declares, not the nested or file-local ones', () => {
    const code = csharpCode(
      [
        'namespace Iodine.Headless.Blazor;',
        'public sealed class ButtonBehavior',
        '{',
        '    private readonly record struct DecidedKey(string Key);',
        '}',
        'internal readonly record struct ButtonHold(long At);',
        '[Flags] public enum ButtonFlags { None }',
        'public delegate AttributeList? ButtonAttributes<TState>(TState state);',
        'file sealed class Hidden { }',
      ].join('\n'),
    );
    expect([...declaredTypes(code)].sort()).toEqual(['ButtonAttributes', 'ButtonBehavior', 'ButtonFlags', 'ButtonHold']);
  });

  it('counts a name where a type can stand, and leaves out members, assignments and declared names', () => {
    expect(uses('private ButtonBehavior behavior = new();')).toContain('ButtonBehavior');
    expect(uses('var x = new CollapsiblePanel(); if (y is FieldRoot r) { }')).toEqual(expect.arrayContaining(['CollapsiblePanel', 'FieldRoot']));
    expect(uses('List<SelectItem> items; (Toggle)value; typeof(Input); Orientation.Horizontal;')).toEqual(
      expect.arrayContaining(['SelectItem', 'Toggle', 'Input', 'Orientation']),
    );
    expect(uses('x = Blazor.Orientation.Vertical; global::Iodine.Headless.Blazor.Form f;')).toEqual(expect.arrayContaining(['Orientation', 'Form']));
    expect(uses('Deserialize(json, IodineJsonContext.Default.TabsSelection);')).toContain('TabsSelection');
    const left = uses('public bool? Toggle { get; init; } long Button; string? Form { get; set; } x.Input; new() { Select = 1 };');
    for (const name of ['Toggle', 'Button', 'Form', 'Input', 'Select']) expect(left).not.toContain(name);
  });

  it('reads a Razor component\'s tags, attribute values and code block, not its text', () => {
    const code = razorCode(
      [
        '@inherits PopupSuiteFixtureBase',
        '@* SliderRoot in a comment *@',
        '<ToolbarRoot Orientation="Orientation.Vertical">',
        '    <SwitchRoot OnClick="() => Select(Menu.First)" />',
        '    <button>Toggle</button>',
        '</ToolbarRoot>',
        '@code {',
        '    private CheckboxRoot? box; // Form',
        '}',
      ].join('\n'),
    );
    const names = [...referencedNames(code, segments)];
    expect(names).toEqual(expect.arrayContaining(['PopupSuiteFixtureBase', 'ToolbarRoot', 'Orientation', 'SwitchRoot', 'Select', 'Menu', 'CheckboxRoot']));
    for (const name of ['SliderRoot', 'Toggle', 'Form']) expect(names).not.toContain(name);
  });

  it('follows uses from file to file, one way, and registers a serializer context\'s types without passing them on', () => {
    const graph = sourceGraph([
      ['src/Iodine.Headless.Blazor/Tabs/TabsTabPosition.cs', 'namespace Iodine.Headless.Blazor;\npublic enum TabsTabPosition { Start }\n'],
      ['src/Iodine.Headless.Blazor/Interop/TabsPayloads.cs', 'namespace Iodine.Headless.Blazor.Interop;\ninternal sealed record TabsSelection(TabsTabPosition Position);\n'],
      ['src/Iodine.Headless.Blazor/Interop/IodineJsonContext.cs', 'namespace Iodine.Headless.Blazor.Interop;\n[JsonSerializable(typeof(TabsSelection))]\ninternal sealed partial class IodineJsonContext;\n'],
      ['src/Iodine.Headless.Blazor/Interop/ScrollAreaTwin.cs', 'namespace Iodine.Headless.Blazor.Interop;\ninternal sealed class ScrollAreaTwin { object o = IodineJsonContext.Default; }\n'],
      ['src/Iodine.Headless.Blazor/Interop/TabsTwin.cs', 'namespace Iodine.Headless.Blazor.Interop;\ninternal sealed class TabsTwin { object o = IodineJsonContext.Default.TabsSelection; }\n'],
    ]);
    expect([...affectedFiles(graph, ['src/Iodine.Headless.Blazor/Tabs/TabsTabPosition.cs'])].sort()).toEqual([
      'src/Iodine.Headless.Blazor/Interop/TabsPayloads.cs',
      'src/Iodine.Headless.Blazor/Interop/TabsTwin.cs',
      'src/Iodine.Headless.Blazor/Tabs/TabsTabPosition.cs',
    ]);
    expect([...affectedFiles(graph, ['src/Iodine.Headless.Blazor/Interop/TabsTwin.cs'])]).toEqual(['src/Iodine.Headless.Blazor/Interop/TabsTwin.cs']);
  });

  it('reads the fixture catalog and the fixture names a spec quotes', () => {
    const catalog = fixtureCatalog('{\n        ["toolbar-switch"] = new(typeof(ToolbarSwitchFixture)),\n        ["probe"] = new(typeof(ProbeFixture), Prerender: true),\n}');
    expect(Object.fromEntries(catalog)).toEqual({ 'toolbar-switch': 'ToolbarSwitchFixture', probe: 'ProbeFixture' });
    expect([...quotedFixtures("await gotoFixture(page, mode, 'toolbar-switch'); const f = { fixture: \"probe\" }; `${name}-enter`; 'other'", catalog)]).toEqual([
      'toolbar-switch',
      'probe',
    ]);
  });
});

// Audit 2026-12-01 (F1), on the repository's own tree: a family folder holds behaviours other families are built on
// (Button/ButtonBehavior.cs, Field/CheckableFieldBehavior.cs, Collapsible/CollapsiblePanelBehavior.cs), and a family's
// specs may be named with a hyphen. PRs 403 and 408 changed Select only and ran select.spec.ts alone, without the five
// select-*.spec.ts files.
describe('the repository tree', () => {
  const repository = readRepository(fileURLToPath(new URL('../..', import.meta.url)));
  const runTree = (changed) => classify({ changed, labels: [], event: 'pull_request', ...repository });

  it('a change under Select/ runs every Select spec, select-nav.spec.ts among them', () => {
    const result = runTree(['src/Iodine.Headless.Blazor/Select/SelectRoot.cs']);
    expect(result.l4).toBe('scoped');
    for (const spec of ['select.spec.ts', 'select-aligned.spec.ts', 'select-form.spec.ts', 'select-lifecycle.spec.ts', 'select-nav.spec.ts', 'select-press.spec.ts']) {
      expect(result.specs).toContain(`tests/browser/${spec}`);
    }
  });

  it('a change under Menu/ runs menu-figures.spec.ts', () => {
    expect(runTree(['src/Iodine.Headless.Blazor/Menu/MenuRoot.cs']).specs).toContain('tests/browser/menu-figures.spec.ts');
  });

  it('a change to Button/ButtonBehavior.cs runs the specs of the families built on it', () => {
    const result = runTree(['src/Iodine.Headless.Blazor/Button/ButtonBehavior.cs']);
    expect(result.l4).toBe('scoped');
    for (const family of ['button', 'tabs', 'radio', 'navigation-menu', 'toggle', 'checkbox', 'switch', 'collapsible', 'accordion', 'select', 'menu', 'dialog', 'alert-dialog']) {
      expect(result.families).toContain(family);
    }
    expect(result.specs).toContain('tests/browser/button-behavior.spec.ts');
    expect(result.specs).toContain('tests/browser/tabs.spec.ts');
    expect(result.specs).toContain('tests/browser/navigation-menu.spec.ts');
  });

  it('a change to Collapsible/CollapsiblePanelBehavior.cs runs accordion.spec.ts', () => {
    const result = runTree(['src/Iodine.Headless.Blazor/Collapsible/CollapsiblePanelBehavior.cs']);
    expect(result.specs).toContain('tests/browser/collapsible.spec.ts');
    expect(result.specs).toContain('tests/browser/accordion.spec.ts');
  });

  // A family's helper module directly under tests/browser is imported by other families' specs too: autocomplete's
  // specs import combobox.helpers.ts, context-menu's and menubar's import menu.helpers.ts.
  it('a change to a helper module under tests/browser runs every spec that imports it', () => {
    const result = runTree(['tests/browser/combobox.helpers.ts']);
    expect(result.l4).toBe('scoped');
    expect(result.specs).toContain('tests/browser/combobox.spec.ts');
    expect(result.specs).toContain('tests/browser/autocomplete.spec.ts');
    expect(runTree(['tests/browser/menu.helpers.ts']).specs).toEqual(expect.arrayContaining(['tests/browser/menubar.spec.ts', 'tests/browser/context-menu.spec.ts']));
  });

  // A spec also covers the families its fixtures render: toolbar.spec.ts's Switch block renders a SwitchRoot inside a
  // ToolbarRoot, though nothing under Toolbar/ uses Switch's types.
  it('a change under Switch/ runs toolbar.spec.ts, whose fixtures render a switch in a toolbar', () => {
    const result = runTree(['src/Iodine.Headless.Blazor/Switch/SwitchRoot.cs']);
    expect(result.specs).toContain('tests/browser/switch.spec.ts');
    expect(result.specs).toContain('tests/browser/toolbar.spec.ts');
  });

  // The dependents the hand-kept list held until 2026-12-01 (ADR 11 Amendments 2026-10-29 to 2026-11-18) are found.
  it.each([
    ['src/Iodine.Headless.Blazor/Dialog/DialogPopupBehavior.cs', ['alert-dialog', 'drawer']],
    ['src/Iodine.Headless.Blazor/Menu/MenuTriggerBehavior.cs', ['context-menu', 'menubar']],
    ['src/Iodine.Headless.Blazor/Combobox/ComboboxStore.cs', ['autocomplete']],
  ])('a change to %s also runs the specs of %j, built on it', (path, dependents) => {
    const result = runTree([path]);
    for (const family of dependents) {
      expect(result.families).toContain(family);
      expect(result.specs).toContain(`tests/browser/${family}.spec.ts`);
    }
  });

  it('the dependence runs one way: a change to a shell family scopes to that family', () => {
    expect(runTree(['src/Iodine.Headless.Blazor/AlertDialog/AlertDialogRoot.cs']).families).toEqual(['alert-dialog']);
    expect(runTree(['src/Iodine.Headless.Blazor/Autocomplete/AutocompleteRoot.cs']).families).toEqual(['autocomplete']);
  });

  it('a change to Field/CheckableFieldBehavior.cs runs the checkable families\' specs', () => {
    const result = runTree(['src/Iodine.Headless.Blazor/Field/CheckableFieldBehavior.cs']);
    for (const family of ['field', 'checkbox', 'checkbox-group', 'switch', 'radio', 'radio-group']) {
      expect(result.families).toContain(family);
    }
  });
});

describe('workflow outputs', () => {
  it('writes the keys the workflow reads, with specs space-separated and empty for full L4', () => {
    const scoped = formatOutputs(run(['src/Iodine.Headless.Blazor/Tabs/TabsRoot.cs']));
    expect(scoped).toBe(
      [
        'docs=false',
        'code=true',
        'site=true',
        'consumers=true',
        'l4=scoped',
        'run-l4=true',
        'families=tabs',
        'specs=tests/browser/tabs.indicator.spec.ts tests/browser/tabs.spec.ts',
      ].join('\n') + '\n',
    );
    const full = formatOutputs(run(['playwright.config.ts']));
    expect(full).toContain('l4=full\n');
    expect(full).toContain('specs=\n');
  });
});

// Review of the audit F1 change (2026-12-01), on a scratch checkout: what the script reads from git and from the specs.
describe('reading a checkout', () => {
  const script = fileURLToPath(new URL('./classify-paths.mjs', import.meta.url));
  const write = (root, path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const git = (root, ...args) =>
    execFileSync('git', ['-c', 'user.name=classify', '-c', 'user.email=classify@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const checkout = () => {
    const root = mkdtempSync(join(tmpdir(), 'classify-paths-'));
    for (const stem of ['select', 'combobox', 'autocomplete']) write(root, `docs/components/${stem}.md`, `# ${stem}\n`);
    write(root, 'tests/browser/select.spec.ts', "import { test } from './helpers';\n");
    write(root, 'tests/browser/combobox.spec.ts', "import { test } from './helpers';\n");
    git(root, 'init', '-q', '-b', 'main');
    return root;
  };
  const outputs = (root, base, head) =>
    Object.fromEntries(
      execFileSync('node', [script, '--event', 'pull_request', '--base', base, '--head', head, '--labels', ''], { cwd: root, encoding: 'utf8' })
        .split('\n')
        .filter((line) => /^[a-z0-9-]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );

  // `git diff --name-only` detects a rename and prints only the new path, so a file moved out of a family lost that
  // family's specs.
  it('a file moved from one family folder to another scopes both families', () => {
    const root = checkout();
    try {
      write(root, 'src/Iodine.Headless.Blazor/Select/LabeledValue.cs', 'namespace Iodine.Headless.Blazor;\n\npublic readonly record struct LabeledValue(string Label);\n');
      git(root, 'add', '-A');
      git(root, 'commit', '-q', '-m', 'base');
      const base = git(root, 'rev-parse', 'HEAD');
      mkdirSync(join(root, 'src/Iodine.Headless.Blazor/Combobox'), { recursive: true });
      git(root, 'mv', 'src/Iodine.Headless.Blazor/Select/LabeledValue.cs', 'src/Iodine.Headless.Blazor/Combobox/LabeledValue.cs');
      git(root, 'commit', '-q', '-m', 'move');
      const result = outputs(root, base, git(root, 'rev-parse', 'HEAD'));
      expect(result['l4']).toBe('scoped');
      expect(result['families']).toBe('autocomplete combobox select');
      expect(result['specs']).toBe('tests/browser/combobox.spec.ts tests/browser/select.spec.ts');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // A spec's local imports in every form TypeScript resolves: `import './x'` for its side effects, double quotes, and a
  // `.js` suffix that names the `.ts` file.
  it('reads a spec\'s imports with or without a binding, in either quote, and with a .js suffix', () => {
    const root = checkout();
    try {
      write(
        root,
        'tests/browser/autocomplete.spec.ts',
        ["import './setup-autocomplete';", 'import { gotoCombobox } from "./combobox.helpers";', "import { cases } from './select.cases.js';", ''].join('\n'),
      );
      for (const module of ['setup-autocomplete', 'combobox.helpers', 'select.cases']) write(root, `tests/browser/${module}.ts`, 'export {};\n');
      const imports = readRepository(root).specImports.get('tests/browser/autocomplete.spec.ts');
      expect([...(imports ?? [])].sort()).toEqual([
        'tests/browser/combobox.helpers.ts',
        'tests/browser/select.cases.ts',
        'tests/browser/setup-autocomplete.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
