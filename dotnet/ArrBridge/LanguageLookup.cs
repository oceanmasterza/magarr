#nullable enable
using NzbDrone.Core.Languages;

namespace NzbDrone.Core.Parser;

// The unchanged Newznab parser only calls FindByName. Avoid pulling in TV filename
// generation through the upstream IsoLanguages.Find code path, which is unused here.
public static class IsoLanguages
{
    public sealed record Entry(Language Language);
    public static Entry? FindByName(string name)
    {
        var language = Language.All.FirstOrDefault(value => value.Name.Equals(name, StringComparison.InvariantCultureIgnoreCase));
        return language is null ? null : new Entry(language);
    }
}
