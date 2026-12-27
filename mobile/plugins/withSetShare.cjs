const { IOSConfig, withFinalizedMod, withXcodeProject } = require('expo/config-plugins');
const plist = require('@expo/plist').default;
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const extension = 'expo-sharing-extension';
const privacy = 'PrivacyInfo.xcprivacy';

// Keep Expo's target, shared payload format and App Group. Use a controller
// that completes in the share sheet without trying to launch another app.
module.exports = config => {
  // Expo chains Xcode mods in reverse order. Register this plugin first
  // so expo-sharing has already created the target when this mod runs.
  config = withXcodeProject(config, mod => {
    const project = mod.modResults;
    const share = Object.values(project.pbxNativeTargetSection()).find(t => t.name === extension);
    if (!share) throw Error('The SET share controller requires the expo-sharing iOS target.');
    const builds = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, share.buildConfigurationList);
    for (const [, { buildSettings }] of builds) {
      buildSettings.APPLICATION_EXTENSION_API_ONLY = 'YES';
      buildSettings.INFOPLIST_KEY_CFBundleDisplayName = 'SET';
    }
    // Expo names every extension phase "Embed Foundation Extensions".
    // A lookup by "Resources" can silently attach the file to the app.
    const phases = project.hash.project.objects.PBXResourcesBuildPhase;
    const resources = share.buildPhases.map(phase => phases[phase.value]).find(Boolean);
    if (!resources) throw Error('Missing share extension resources phase.');
    const file = project.addFile(`${extension}/${privacy}`, project.getFirstProject().firstProject.mainGroup);
    if (file) {
      file.uuid = project.generateUuid();
      project.addToPbxBuildFileSection(file);
      resources.files.push({ value: file.uuid, comment: privacy });
    }
    return mod;
  });
  return withFinalizedMod(config, ['ios', installController]);
};

async function installController(mod) {
  const name = 'ShareIntoViewController.swift';
  const directory = join(mod.modRequest.platformProjectRoot, extension);
  const target = join(directory, name);
  if (!existsSync(target)) throw Error('Generate the expo-sharing extension before the SET controller.');
  const source = [name, 'ShareInbox.swift'].map(file => readFileSync(join(__dirname, file), 'utf8'));
  writeFileSync(target, source.join('\n'));
  const info = join(directory, 'Info.plist');
  const values = plist.parse(readFileSync(info, 'utf8'));
  values.CFBundleDisplayName = 'SET';
  writeFileSync(info, plist.build(values));
  // The extension uses shared defaults, expires old App Group files and
  // reads the size of the specific file the user chose to share.
  writeFileSync(join(directory, privacy), plist.build({
    NSPrivacyAccessedAPITypes: [
      { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
        NSPrivacyAccessedAPITypeReasons: ['1C8F.1'] },
      { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
        NSPrivacyAccessedAPITypeReasons: ['C617.1', '3B52.1'] },
    ],
  }));
  return mod;
}
