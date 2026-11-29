// About 200 of the most common passwords, from public breach-corpus rankings (NordPass, SplashData,
// the HIBP top list). Lower case; Password Checkup compares case-insensitively and also after
// removing trailing digits and symbols ("Password123!" counts as "password").

export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(
  `
123456 123456789 12345678 password qwerty123 qwerty1 111111 12345 secret 123123 1234567890 1234567
000000 qwerty abc123 password1 iloveyou 11111111 dragon monkey 123321 654321 666666 121212 112233
qwertyuiop 1q2w3e4r 1q2w3e4r5t 1qaz2wsx zaq12wsx 987654321 123qwe qwe123 a123456 123456a admin
admin123 administrator root toor letmein welcome welcome1 login master hello hello123 freedom
whatever trustno1 sunshine princess football baseball soccer hockey basketball superman batman
shadow michael jennifer jordan jordan23 hunter hunter2 ranger buster thomas robert daniel andrew
charlie michelle jessica ashley amanda nicole daniel1 george summer winter spring autumn flower
lovely loveme love lover iloveu babygirl angel angel1 cookie chocolate banana orange apple cheese
pepper ginger tigger killer pokemon starwars computer internet samsung google mustang ferrari
corvette harley yamaha mercedes jaguar falcon eagle tiger lion wolf matrix pass pass123 passw0rd
p@ssw0rd p@ssword password123 password12 passwort motdepasse contraseña senha changeme default
guest test test123 testing temp temp123 demo user user123 access access14 qazwsx asdfgh asdfghjkl
zxcvbn zxcvbnm qweasd qweasdzxc 1q2w3e 147258369 159753 7777777 88888888 99999999 555555 222222
333333 444444 777777 888888 999999 101010 131313 123654 1111 0000 1234 4321 696969 aaaaaa abcdef
abcd1234 abc12345 qwer1234 asd123 zxc123 x123456 q1w2e3r4 q1w2e3r4t5 baby123 family friends
forever blessed jesus christ heaven mylove sweety sweetheart butterfly rainbow purple yellow silver
golden diamond secret1 master1 superstar rockstar player gamer minecraft fortnite roblox liverpool
chelsea arsenal barcelona realmadrid juventus manchester newyork london paris berlin india china
america canada mexico qwerty12 1qazxsw2 asdf1234 1234qwer zaq1zaq1 nothing monday friday office
work private
`
    .split(/\s+/)
    .filter(Boolean),
);
