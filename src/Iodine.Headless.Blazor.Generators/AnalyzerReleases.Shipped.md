; Shipped analyzer releases
; https://github.com/dotnet/roslyn-analyzers/blob/main/src/Microsoft.CodeAnalysis.Analyzers/ReleaseTrackingAnalyzers.Help.md

## Release 1.0.0

### New Rules

Rule ID | Category | Severity | Notes
--------|----------|----------|-------
IOD1001 | Iodine.Headless.Blazor | Error | A [PartState] type must be a sealed partial record class
IOD1002 | Iodine.Headless.Blazor | Error | A [PartState] record must be sealed
IOD1003 | Iodine.Headless.Blazor | Error | A [PartState] property must be projectable
IOD1004 | Iodine.Headless.Blazor | Error | A [PartState] record and its containing types must be partial
IOD1005 | Iodine.Headless.Blazor | Error | A [StoreState] type must be a sealed partial record class
IOD1006 | Iodine.Headless.Blazor | Error | A [StoreState] record must be sealed
IOD1007 | Iodine.Headless.Blazor | Error | A [StoreState] record and its containing types must be partial
IOD1008 | Iodine.Headless.Blazor | Error | A [StoreState] record must implement IStoreState of itself
IOD1009 | Iodine.Headless.Blazor | Error | A [StoreState] record must not declare Copy or ShallowEquals
IOD1010 | Iodine.Headless.Blazor | Error | A [StoreState] record must not derive from another record
IOD1011 | Iodine.Headless.Blazor | Warning | A [StoreState] member of a struct type should be comparable without boxing
