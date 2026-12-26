cask "lounge-music" do
  version :latest
  sha256 :no_check

  url "https://github.com/erikenz/lounge/releases/latest/download/lounge-music-universal.dmg"
  name "Lounge Music"
  desc "YouTube Music desktop app"
  homepage "https://github.com/erikenz/lounge"

  app "Lounge Music.app"

  caveats <<~EOS
    Lounge Music is not signed or notarized. On first launch, right-click the
    app in Applications and choose Open.
  EOS
end
