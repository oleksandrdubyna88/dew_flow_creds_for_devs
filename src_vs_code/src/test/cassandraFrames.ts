/**
 * Two answers of real Cassandra servers, byte by byte (issue #519, step 3), and the rows that are in them. Measured on 2027-01-01. Each value was held against `cqlsh`; the vectors
 * against the server's own `SELECT JSON`, because the `cqlsh` of 5.0 cannot read most of them.
 */

const frame = (...lines: readonly string[]): Buffer => Buffer.from(lines.join(''), 'base64');

/** One column of every type and eight rows of ordinary, extreme, empty and missing values. 4.1 and 5.0 send the same bytes. */
export const EVERY_TYPE = frame(
  'hAAABQgAAAfnAAAAAgAAAAEAAAAeAAFwAAF0AAJpZAAJAAFhAAEAAmFhACEACQAgAAAALG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuRHVyYXRpb25UeXBlAAJhYgAhACAACQANAAJhYwAwAAFwAARhZGRyAAMABnN0cmVldAAN',
  'AAJObwAJAAR0YWdzACAADQACYWQAIAAhAA0AMQACAAkACQACYWUAIQALAAYAAWIAAgABYwADAAFkAAQAAWUABgABZgAHAAFnAAgAAWgACQABaQALAAFqAAwAAWsADQABbAAOAAFtAA8AAW4AEAABbwARAAFxABIAAXIAEwABcwAUAAF1AAAA',
  'LG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuRHVyYXRpb25UeXBlAAF2ACAADQABdwAhAA0ACQABeAAiAAkAAXkAMAABcAAEYWRkcgADAAZzdHJlZXQADQACTm8ACQAEdGFncwAgAA0AAXoAMQADAAkADQAgAAkAAAAIAAAABAAA',
  'AAX///////////////////////////////////////////////8AAAAFAAAACQwAAAAIAAAAAAAAAAEAAAAES4AAAP//////////////////////////////////////////////////////////AAAAAwEDBf//////////////////////',
  '////AAAABAAAAAEAAAAGYXNjImlpAAAAIQAAAAEAAAAEAAAAAQAAABEAAAABAAAACQAA/AnSkingAAAAACEAAAABAAAAFAAAAAIAAAAEAAAAAQAAAAQAAAACAAAAAXgAAAANAAAAAXn//////////wAAACUAAAABAAAAHQAAAAEAAAABYQAA',
  'ABAAAAAEAAAAAQAAAAQAAAACAAAAGQAAAAEAAAAIAAABos6L1AAAAAAFAAAAAfsAAAAIACAAAAAAAAEAAAAC/wAAAAABAQAAAAUAAAACbgAAAAg/uZmZmZmZmgAAAAQ9zMzNAAAABIAAAAAAAAAIAAABotErIccAAAAQEj5FZ+ibEtOkVkJm',
  'FBdAAAAAAAzQutC70Y7RhyAicSIAAAANAY7pD/bDc+DuTj8K0gAAABBQVU1uKbsR5bNF/v+BnNyfAAAABH8AAAEAAAAEgABRUwAAAAgAABrlwx+JFQAAAAKAAAAAAAGAAAAACRwG/BrABKXGEgAAAA4AAAACAAAAAWEAAAABYgAAAB4AAAAC',
  'AAAAASIAAAAEAAAAAgAAAAFrAAAABAAAAAEAAAAcAAAAAwAAAAQAAAABAAAABAAAAAIAAAAEAAAAAwAAABoAAAABeAAAAAQAAAAHAAAACQAAAAEAAAABdAAAACQAAAAEAAAAAf////8AAAAUAAAAAgAAAAQAAAABAAAABAAAAAIAAAAEAAAA',
  'CP///////////////////////////////////////////////wAAAAV///158f////////////////////////////////////////////////////////////////////////////////////////////////////8AAAAEAAAAAgAAAAD/',
  '/////////////////////////wAAAAiAAAAAAAAAAP////8AAAABAAAAAAUAAAGR8QAAAAh/+AAAAAAAAAAAAAT/gAAAAAAABAAAAAAAAAAI////////////////AAAAAAAAAAL/f/////8AAAAQIAENuAAAAAAAAAAAAAAAAQAAAAR/2Se0',
  'AAAACAAAAAAAAAAAAAAAAgAAAAAAAQAAAAADAAMA////////////////AAAADAAAAAD//////////wAAAAz///////////////8AAAAEAAAABP///////////////////////////////////////////////wAAAAYAAAAAz/QAAAAIf+//',
  '//////8AAAAEAIAAAP////////////////////8AAAACAID/////AAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAE/////////////////////wAAAAoAAP4CR1P8pcAA//////////////////////////8AAAAEAAAAB///////////////////',
  '/////////////wAAAAD/////AAAAAAAAAAD//////////wAAAAAAAAAAAAAAAP////8AAAAA/////wAAAAD/////////////////////////////////////////////////////AAAABAAAAAb/////////////////////////////////',
  '//////////////8AAAAFAAAACgD/////AAAABEfxIGX//////////////////////////////////////////////////////////////////////////////////////////wAAAAQAAAAD////////////////////////////////////',
  '////////////AAAABf//7HgBAAAACIAAAAAAAAAAAAAABH9/////////AAAACHzmbFDihAAA//////////8AAAAR/wAAAAAAAAAAAAAAAAAAAAD/////AAAABAECAwQAAAAEAAAAAf///////////////wAAAAMAAAD/////////////////',
  '/////////w==',
);

export const EVERY_TYPE_ROWS: readonly string[] = [
  String.raw`[5,null,null,null,null,null,null,null,null,null,1.2E-8,5e-324,16777216,null,null,null,null,null,null,null,null,null,null,null,"-1mo2d3ns",null,null,null,null,null]`,
  String.raw`[1,"asc\"ii",{"1":["1h30m"]},[[[1,2],"x"]],{"street":"y","No":null,"tags":null},[{"a":[1,2]}],{"2027-01-01T00:00:00.000Z":-0.5},9007199254740993,"0xff00",true,1.10,0.1,0.1,-2147483648,"2027-01-01T12:13:14.567Z","123e4567-e89b-12d3-a456-426614174000","ключ \"q\"",123456789012345678901234567890,"50554d6e-29bb-11e5-b345-feff819cdc9f","127.0.0.1","2027-01-01","08:12:54.123456789",-32768,-128,"1y2mo3d4h5m6s7ms8us9ns",["a","b"],{"\"":2,"k":1},[1,2,3],{"street":"x","No":7,"tags":["t"]},[1,null,[1,2]]]`,
  String.raw`[8,null,null,null,null,null,null,null,null,null,-1.5E-2147483000,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null]`,
  String.raw`[2,"",null,null,null,null,null,-9223372036854775808,null,false,-1.5E-400,"NaN","-Infinity",0,"1969-12-31T23:59:59.999Z",null,"",-129,null,"2001:db8::1","-005000-01-01","00:00:00.000000000",0,0,"-2d",null,null,null,{"street":"","No":null,"tags":null},[null,null,null]]`,
  String.raw`[4,null,null,null,null,null,null,null,null,null,-12300,1.7976931348623157e+308,1.1754944e-38,null,null,null,null,128,null,"::",2147483647,null,null,null,"89h4m48s",null,null,null,null,null]`,
  String.raw`[7,null,null,null,null,null,null,"",null,"","",null,null,"","","",null,"",null,"",null,null,null,null,null,null,null,null,null,null]`,
  String.raw`[6,null,null,null,null,null,null,null,null,null,0E-10,null,123456.79,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null]`,
  String.raw`[3,null,null,null,null,null,null,null,null,null,1E+5000,-0.0,3.4028235e+38,null,9000000000000000000,null,null,-340282366920938463463374607431768211456,null,"1.2.3.4",-2147483647,null,null,null,"0s",null,null,null,null,null]`,
];

/** Vectors of 5.0, which version 4 of the protocol describes by the class names of the server. */
export const VECTORS = frame(
  'hAAABQgAAA4sAAAAAgAAAAEAAAAbAAFwAAF2AAJpZAAJAAFhAAABUW9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuVmVjdG9yVHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLkZyb3plblR5cGUob3JnLmFwYWNo',
  'ZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5Vc2VyVHlwZShwLDYxNjQ2NDcyLDczNzQ3MjY1NjU3NDpvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlVURjhUeXBlLDRlNmY6b3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5J',
  'bnQzMlR5cGUsNzQ2MTY3NzM6b3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5MaXN0VHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlVURjhUeXBlKSkpICwgMSkAA2FzYwAAAFlvcmcuYXBhY2hlLmNhc3NhbmRy',
  'YS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5Bc2NpaVR5cGUgLCAxKQABYgAAAFhvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNz',
  'YW5kcmEuZGIubWFyc2hhbC5CeXRlVHlwZSAsIDIpAAJiaQAAAFhvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5Mb25nVHlwZSAsIDEpAAJibAAAAFlv',
  'cmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5CeXRlc1R5cGUgLCAyKQACYm8AAABbb3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5WZWN0b3JU',
  'eXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuQm9vbGVhblR5cGUgLCAyKQABZAAAAF5vcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5T',
  'aW1wbGVEYXRlVHlwZSAsIDEpAAJkYgAAAFpvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5Eb3VibGVUeXBlICwgMSkAAmRlAAAAW29yZy5hcGFjaGUu',
  'Y2Fzc2FuZHJhLmRiLm1hcnNoYWwuVmVjdG9yVHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLkRlY2ltYWxUeXBlICwgMikAAmR1AAAAXG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuVmVjdG9yVHlwZShvcmcu',
  'YXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLkR1cmF0aW9uVHlwZSAsIDEpAAFmAAAAWW9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuVmVjdG9yVHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLkZsb2F0VHlw',
  'ZSAsIDMpAAFpAAAAWW9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuVmVjdG9yVHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLkludDMyVHlwZSAsIDIpAANpbmUAAABfb3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIu',
  'bWFyc2hhbC5WZWN0b3JUeXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuSW5ldEFkZHJlc3NUeXBlICwgMikAAWwAAACvb3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5WZWN0b3JUeXBlKG9yZy5hcGFjaGUuY2Fz',
  'c2FuZHJhLmRiLm1hcnNoYWwuRnJvemVuVHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLkxpc3RUeXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuSW50MzJUeXBlKSkgLCAyKQACbHYAIAAAAFlvcmcuYXBh',
  'Y2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5GbG9hdFR5cGUgLCAyKQABbQAAANdvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3Jn',
  'LmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5Gcm96ZW5UeXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuTWFwVHlwZShvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlVURjhUeXBlLG9yZy5hcGFjaGUuY2Fz',
  'c2FuZHJhLmRiLm1hcnNoYWwuSW50MzJUeXBlKSkgLCAxKQABcwAAAFlvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5TaG9ydFR5cGUgLCAyKQABdAAA',
  'AFhvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5VVEY4VHlwZSAsIDIpAAJ0bQAAAFhvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3Rv',
  'clR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5UaW1lVHlwZSAsIDEpAAJ0cAAAAK1vcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5U',
  'dXBsZVR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5JbnQzMlR5cGUsb3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5VVEY4VHlwZSkgLCAxKQACdHMAAABdb3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hh',
  'bC5WZWN0b3JUeXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuVGltZXN0YW1wVHlwZSAsIDEpAAJ0dQAAAFxvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEu',
  'ZGIubWFyc2hhbC5UaW1lVVVJRFR5cGUgLCAxKQABdQAAAFhvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5VVUlEVHlwZSAsIDEpAAJ2aQAAAFtvcmcu',
  'YXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5JbnRlZ2VyVHlwZSAsIDIpAAJ2dAAAAIhvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFsLlZlY3RvclR5',
  'cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5WZWN0b3JUeXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuVVRGOFR5cGUgLCAxKSAsIDIpAAJ2dgAAAIlvcmcuYXBhY2hlLmNhc3NhbmRyYS5kYi5tYXJzaGFs',
  'LlZlY3RvclR5cGUob3JnLmFwYWNoZS5jYXNzYW5kcmEuZGIubWFyc2hhbC5WZWN0b3JUeXBlKG9yZy5hcGFjaGUuY2Fzc2FuZHJhLmRiLm1hcnNoYWwuSW50MzJUeXBlICwgMikgLCAyKQAAAAEAAAAEAAAAAQAAABsaAAAAAXMAAAAEAAAA',
  'AQAAAAkAAAABAAAAAXEAAAACAXEAAAAEAQEBAgAAAAgAIAAAAAAAAQAAAAMB/wAAAAACAQAAAAAFBIAAUVMAAAAIP7mZmZmZmZoAAAAMBQAAAAJuBQAAAAACAAAACgkAAPwJ0pIp4AAAAAAMPczMzUAAAADAQAAAAAAACAAAAAEAAAACAAAA',
  'FgR/AAABEAAAAAAAAAAAAAAAAAAAAAEAAAAiDAAAAAEAAAAEAAAAARQAAAACAAAABAAAAAIAAAAEAAAAAwAAABwAAAACAAAACD+AAABAAAAAAAAACEBAAABAgAAAAAAAEhEAAAABAAAAAWsAAAAEAAAAAQAAAAYCAAECAAIAAAALAWEI0LrQ',
  'u9GO0YcAAAAJCAAAA2LUF64AAAAADg0AAAAEAAAAAQAAAAF6AAAACAAAAaLOi9QAAAAAEFBVTW4puxHls0X+/4Gc3J8AAAAQEj5FZ+ibEtOkVkJmFBdAAAAAAAUCAIAB/wAAAAYCAXgCAXkAAAAQAAAAAQAAAAIAAAADAAAABA==',
);

export const VECTOR_ROWS: readonly string[] = [
  String.raw`[1,[{"street":"s","No":1,"tags":["q"]}],["q"],[1,2],[9007199254740993],["0xff","0x"],[true,false],["2027-01-01"],[0.1],[1.10,2],["1h30m"],[0.1,2,-3],[1,2],["127.0.0.1","::1"],[[1],[2,3]],[[1,2],[3,4]],[{"k":1}],[1,2],["a","ключ"],["01:02:03.000000000"],[[1,"z"]],["2027-01-01T00:00:00.000Z"],["50554d6e-29bb-11e5-b345-feff819cdc9f"],["123e4567-e89b-12d3-a456-426614174000"],[128,-1],[["x"],["y"]],[[1,2],[3,4]]]`,
];
