Pod::Spec.new do |s|
  s.name = 'SetDiscovery'
  s.version = '1.0.0'
  s.summary = 'Find SET Connect services on the local network'
  s.author = 'SET contributors'
  s.homepage = 'https://github.com/GucciGross/SETv2'
  s.license = 'AGPL-3.0'
  s.source = { :git => 'https://github.com/GucciGross/SETv2.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.dependency 'ExpoModulesCore'
end
