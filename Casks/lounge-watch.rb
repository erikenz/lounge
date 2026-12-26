cask "lounge-watch" do
  version :latest
  sha256 :no_check

  url "https://github.com/erikenz/lounge/releases/latest/download/lounge-watch-universal.dmg"
  name "Lounge Watch"
  desc "YouTube desktop app"
  homepage "https://github.com/erikenz/lounge"

  app "Lounge Watch.app"

  caveats <<~EOS
    Lounge Watch is not signed or notarized. On first launch, right-click the
    app in Applications and choose Open.
  EOS
end
