Pod::Spec.new do |s|
  s.name = 'OCCNotificationDismissal'
  s.version = '0.0.1'
  s.summary = 'Native notification dismissal and sequence fencing'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'OCC'
  s.homepage = 'https://occ.dev'
  s.source = { :git => 'https://github.com/stablyai/occ.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
