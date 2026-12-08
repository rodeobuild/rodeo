// Checks the JPEG decoder (codecs' jpeg.ts) under Node. Run from web/:
//   npx tsx packages/emf/src/emfJpeg.check.ts
// The fixtures are small JPEGs that Pillow 13 wrote from one synthetic picture each: a progressive (SOF2) file, its
// baseline twin (same pixels, same quality, same subsampling) and, where noted, Pillow's own decode of the twin.
// The 4:2:0 and 4:2:2 decodes are compared with Pillow's (libjpeg-turbo, fancy upsampling).
// Progressive files carry Pillow's spectral selection and successive approximation (DC and AC refinement scans),
// and the restart files carry restart markers. Nothing is read from disk: the bytes are in this file.

import { decodeJpeg, decodeJpegSamples } from "@rodeo.build/codecs";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

interface Fixture {
  readonly prog: string;
  readonly base: string;
  /** Pillow's decode of the baseline twin, as the samples a PDF reader would see (Adobe CMYK turned back to as stored) */
  readonly pil?: string;
  readonly size: readonly [number, number, number];
  readonly restart: boolean;
}

const FIXTURES: Record<string, Fixture> = {
  "gray_17x9": {
    prog: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/wgALCAAJABEBAREA/8QAGAAAAgMAAAAAAAAAAAAAAAAAAAQCBQb/2gAIAQEAAAABx9hEQa//xAAbEAAABwEAAAAAAAAAAAAAAAAAAQIDBBQzEv/aAAgBAQABBQJpquTfUdVYHtA0H//EAB0QAAAFBQAAAAAAAAAAAAAAAAABAhASERMxYaH/2gAIAQEABj8CWZrrLQxO5xkv/8QAHRAAAgIBBQAAAAAAAAAAAAAAABEBIVEQMYGx8f/aAAgBAQABPyG7SmCTEcyzhT0fB2za0//aAAgBAQAAABCn/8QAHxAAAQMDBQAAAAAAAAAAAAAAAQARoRAxwSFBcbHw/9oACAEBAAE/EDst9HYC94QbXGHz3fjZeoUbBSqf/9k=",
    base: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/wAALCAAJABEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APINI0o+HYLyeW8897kLx5e3bt3e5z1/St/Txc+HbtHaP7Y+o9BnZ5Wz8853+3Smf8Iw39z9KSX/AJDdr9G/pWD4B/5CK/WtWv/Z",
    pil: "KiUUEltiWFVQRkA2bW95ezohHRkQW1lbWExCNil3dHh5QSMVFQxeWVlJQz41KXl1eHtIFw8VF1laWEdBNSwzbnt4b1BQVlxXYFRLQ1FhbWo0MT9PWk9XXmBYUUhBWmJseSs5RU1jXlldWVVLQzFhbXd/MD1OXmxfV2RVUT9EM2l0dnc8RVNmdV9dWVM7SVplKiouNkFPYG5Q",
    size: [17, 9, 1],
    restart: false,
  },
  "rgb444_24x20": {
    prog: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wgARCAAUABgDAREAAhEBAxEB/8QAFwABAQEBAAAAAAAAAAAAAAAABgUABP/EABgBAQEBAQEAAAAAAAAAAAAAAAQGBQMC/9oADAMBAAIQAxAAAAEiK27wZ1DnlxHaWJMIS9SFEFdP0Vovj//EABwQAAICAgMAAAAAAAAAAAAAAAEDAgQSFAUhMv/aAAgBAQABBQJStcQyryUdaJdiawCRBetFQybx3qj23//EACYRAAEDAgUDBQAAAAAAAAAAAAIBAxEABAUSE0HBFSKBMlFhkeH/2gAIAQMBAT8B0OmC4ZHOaOadecwxyfUrniI+/enLrpQB2SpTvFXuMKyovGEztP5TLg2QI6aTVw0mFAaZ82bxU6tx3VhLxEb6r8c1YOKb7qrtHNf/xAAeEQABBAIDAQAAAAAAAAAAAAABAAIDERMhBBIxUf/aAAgBAgEBPwGefMQK8TpBMPlK85O/E+HtbQVPchoIPzkaU+mrmNFNU4poX//EACAQAAEEAQQDAAAAAAAAAAAAAAABAhESAxMiMWEhgaH/2gAIAQEABj8Ceqvm3RxfU+DNlrdjcjsczwkiPVsjt9rdHky+jJJ//8QAHhAAAgICAgMAAAAAAAAAAAAAAREAITFRQYGh0fH/2gAIAQEAAT8hu0pok4rJZ0p9ibc2iShs0GhHlhwGoEexNILlXDJOcj2l5wS8z//aAAwDAQACAAMAAAAQR4yhv//EAB8RAAICAgMAAwAAAAAAAAAAAAERACExQVFhcYGx8P/aAAgBAwEBPxAE0PEkvRbfWIIGP0fJ+Etugij4UJdF5jv51QknbcjUeFHAax2j9QD3JqifZ5jbFw1Vidnpoj//xAAgEQACAgEDBQAAAAAAAAAAAAABEQBBYSExwVFxgZHh/9oACAECAQE/EEAmq+0Ng082/S2hrYTPWIpFa+wDzJQ5BQDLgbcCAM8QY4t8T//EACAQAAICAgICAwAAAAAAAAAAAAERADEhUWFxQcGhsfD/2gAIAQEAAT8QMtPh9gLv4mlzh++31qACVb0Au4zAVg4J5XI8Qho3YLlHcGm6GhPk7gFJlawZK0Eer8E//9k=",
    base: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAUABgDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyPSNLPhyC8nkvPPe5C8eXt27d3uc9f0rxsdjvrkoxUbct+voftiwL4ZpYitUrc7q8vS1rc3m73v5bG9Y/afDt2jtH9tfUegzs8rZ+ec7/AG6V4FXEQxsWr8qh873+62x89i8ZiOGcQpte1liP+3eTk/8AAr35vK1ut9Oh0uYeGbaxUWH2h7ndj95t27dvsc9awc/r8p+/ZRt59z5fEZquFKNBKjzyq832uW1reTvucRNrD2klrqFxp/mGXcI4/NxtxjPOPcdq9utg/aqVKMrW62/4J9HnfGE8FOlja9Dmc72jzWta19eV910F8Mwx6PBFfT25lZz8q7tuce+D615WOU8TNwi7WPzHBYmnktGOLrQ5m9le23nZ/keg2WmL4YtbpBe/aHuNuT5e3GM+59a8uFd46UW42S87nVmGFjwpQrwVf2jqW6ctrX833PItJjW51Yeb83zV+h45clLQ8PmeKzD95rqet/Dl2e71Z25ZfKx/4/X5/nFKKjTS8/0P0XhLGValfHTk9Vyf+3na+BT52q6g0nJQJt9vvf4V5ePgoUoJdb/oY5DiJ18fi5T1ceW3/kx//9k=",
    pil: "iQA3VwhBIgg4Hgg2+Bgw/xsy8hku0SQ4si0omigoZjUwODk750Ag6UEm+Eoo/0EkJUkjM1w8VFg/gmErtV5K3mct92Ap/nE7YAAwPgs2IBI2AxUr/xUm8h0h5SUkyywppSovfy0iRDkZIzId+kQs/z4v+0kl+0saLEwJRl4kc1stoGges2hA0nQu628x+H9ISA1FKQc6Gw46ABUu/xM14h8t0SgtrSEiiCsZYzMlMT0pHTQX/Uoi/0MX8U8g41gxUlMnW2Iug14nxGkY2Gg6/3Ir/24k8XwsQQIvHAklEBglDhsr+xIv6xk2yCgyjiwjXjouRDEqKTIhD08T/zcd8FQX4lYY0k8ZW1YwbGAuoF0m6Wke02g++3Q8/3E18H442BQ47BU3+hY33ho+8CgZuiwgnywZkScRuS0W1ToM7UIK/TEWAVYVEkMlLkwoTFkkZl0YlmQfzWEgzm4YHW4iAnogDHkmG4Aw7gko8xUk9x8i9h422SYPuiYmji4gbzQWuDsn1zoR+TsH904XB0MQC1MjNlMbXVEJd18ZqWMd4GMh4XAiCG8qAHsuEXw2LoE7/hVE+xEs/Rol4h040SMamykxbzItSysU1ToM6kIV/0Ic/lQZEkgMG1gITlgPdl8ZqWIsv2gh4moc7HUjEW4nFngrMHknQX8c8xtA9hIj/yMhwykp0B8NdyseXT8lQjUJ8TcQ8UgP+EoL8k8AKE0ZPlMOaVYJg2kItWQL02sI+XEN930aAHYfAYMrK4gtTI0l/hUo9h4t3SgxwSgqcCsMjTARuzga3zsiAEkKET8OC0YOBEcANlkJTFkBeWMNt14cLG0bGGwfE2shHXIU5nY03IQju4chk4wk/xox7R8zwiYzpCcthScbpi8ZzzkW6T0PAEQLDUEQE00QGFEEUF4JaVwAjWUFv2MOJGwACnEGAXYLEn4G1oAtzYkkoZAobZYs9hsx0yExqSoxjTEypjIzwzoq5EEY80MHAEkUD0gRGlENLFIAYlgAgVkApGYAyW0KEm4ZAHgdAIAdE4UUxH8xwoMmkIglWI8p4yszyCsmpS4YhDERpy4ZxDQZ9joV/zoNDUEQFUkLIlcHQ2AGeGQOpmIR0GYY7WsdEWwPB3cVDn8XKoQSqoMopoUkfoooVZExJyMxUyQuhCkuhzMxVzswHEQpAEweAE8TAFgRFVgLR1UGblgMaVkLSGEFHWwAAHcA/3QS9Xoa3oAcuoYYwowig5EgSZUpI5oyNjAyaS0lnS4bqzIdKTkKCDwVAEMeCkYgEU0NKVMHXFcGfGIVW2QVQGkbKGoTDXEO/3UJ/nkS6HwXwIMYmo4eY5UiO5krKJ01VSozfi0prjYl1Tw2DEcRCUUjBUkkDk0iKlMbQ1kRd1cKh2IUP18KHmkWEWoWAHYV8nwl5X8ryoItqIQsdowoTpAmLZMlHZgmgCk6li4vsjgt5TtIAEYVD0EmDkggFE8VM1AgVVsbkV8WmG0fO2gNEHEUCG8UAHwV7X4L1IQRq4oZjI4jWpQmO5cqFpwpAKIndjA6TjY2JToxDz8vAEUnAEwfC1EbKFMetFYZil0cXGQbLGcX/GwW9W8W/nQZ/Xof3n0fyIchmIofYZQtxpMey58y6p8s/6UtYDM4OzgzGD4xC0IvAkcqAk0iHVMhPlQlnVkcd2AdS2UcImkZ+m8a8XQa9nkc8X8fzYEhsIshf4sbVpUt0pQj36A39qAx/6QtRTc3IjwzCEEyBUQxCEgtE1AnNFQlWlYpfl8fWmMgOGcfGGwe93Uh8Hoi7H4f4IQhuYcmj44iYI8dSJUt4Zcq96E8/6I0/6csNTk6Fj41AEMyAkc0C0swG1IqQVcoaVgsaGImRmYlJ2khE24h+XYm8nwl54Ah0oQgrIgoepAkSpQhO5Yv65kt/6A+/6Y48awt",
    size: [24, 20, 3],
    restart: false,
  },
  "rgb420_rst_40x30": {
    prog: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wgARCAAeACgDASIAAhEBAxEB/8QAGgAAAgMBAQAAAAAAAAAAAAAAAAUCBAYBB//EABYBAQEBAAAAAAAAAAAAAAAAAAUEBv/dAAQAAv/aAAwDAQACEAMQAAAByl+pyVx0Tehgf//QbjcyMfkWvgLt/wD/0bFtXrMaarM+aKv/xAAfEAACAgMAAgMAAAAAAAAAAAABAwIEABMUBhIRIyT/2gAIAQEAAQUCUrnEPavL/9BZ5o/AgP/Rq1cLvXP/0qwCYxXzR//TQqSJA6R//9SuvZiFas//1RIokj80f//WszXQq1ftP//X3g5UiAP/0Ep54+RWZqt//8QAKhEAAQEHAQYHAAAAAAAAAAAAAQMAAgQREiExgQUTIiNBcQYUUmFykdH/2gAIAQMBAT8BjdoJJPBxG1Pfh975qno0a4qtyzwgdjTPtmqWjf/QeRgHDu1Hbj5W6sNxAJ70vTJwb6n6OG//0fNLRXMdsBjBp/aiNGhvDEOsmHl1C6fSLyHS8+udW//EAB8RAAEFAAEFAAAAAAAAAAAAAAEAAgMEEQUSFCFh8P/aAAgBAgEBPwGy9x0uRuAHfiv/0O6lPkFXy+Y9K//RmjbGcXH0GPhD5Bu+1//EACMQAAICAQQCAgMAAAAAAAAAAAECABIRAyExYROhBCJxgfD/2gAIAQEABj8Ccl826nF/J6n/0E+lrdzxrP/RbTV/ycRdRtPOeBmf/9IOVzGF7W6n/9OoN7+oihM2n//UZ2PEZ2bNp//VDFbX9RDS1p//1nd2JUc4EuZ//9ddQp+szyHef//Qc2tbqD4g+y7E7Y3/AIz/xAAfEAACAgIDAAMAAAAAAAAAAAABEQAhMVFBYfGBkdH/2gAIAQEAAT8hu0pok4jJZ8Kez//QXbm0SULMezP/0VdDAY8waE//0mAhwGoO6E0n/9M7ZZlKnsM5rW0p/9QdFrSzDC4JSxP/1WTeIap7FOOblT//1h7RBKw8AfZgJGBoT//XIOHx4QsDTif/0CXkmiT/AGFQba4O7YXXnqf/2gAMAwEAAgADAAAAEJy//9Dzf//RiA//xAAdEQEAAwADAAMAAAAAAAAAAAABESExAEFRcYHx/9oACAEDAQE/EH6hYehRUBkEB8tiDcTCEmQChaCvqMGf/9CdB3BhKhTdO/nGa0mAT0oLgh9ta//RZVVVdi1hBmCPfgT1ZmCGuiyE1VGx5//EAB8RAAICAwACAwAAAAAAAAAAAAERACExcYFBUWGR0f/aAAgBAgEBPxAVYer+Kwl2GwFk7FN4T7P/0PTx1fiFIBAZFcH2Mz//0WDZOch/iB7DtzuCErS3P//EACEQAAICAQQDAQEAAAAAAAAAAAERACExQVFhcYGhwbHR/9oACAEBAAE/EDJb0/QF59Slz0H97fXE/9AIzFviC8wYLN4U/E//0Wn7byVT71jeBVGidrkaT//SION3Bco7wTM0OFPk7z//06VD5G5LfTEU+DaKuC8+p//UPFhJLLvV1j3BcREpq+bz6n//1b/WGzmqLfTELARBiS4O8//WvWIJGgHkgFkC7IFxaABla8z/1wKSHAN616bR6gY2vzP/0CpWl/QFwDDWIQFwQxAEOVnh/9k=",
    base: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAeACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/90ABAAC/9oADAMBAAIRAxEAPwDyrSNLPh2C8nlvPPe5C8eXt27d3uc9f0rds/tPh27R2j+2vqI4GdnlbPzznf7dKyZtZe0e11C40/zDLuEcfm424xnnHuO1J4bjj0e3ivZ7cys5+Vd23OPfB9a8zM61WSlKprf018tNrW+Z9znfEOEwlWNDBvlVPVP3v3abTcmpJ8zqKTSX2d97W7PTZx4YtrFRYfaHud2P3mzbt2+xz1oeKOxhGn2zlzn5nxjP4VPaaavhi2uoxe/aHuNuT5ezGM+59a7nQdIuNAunt45vtj3+Nzbdnlbc+5znd7dK+HnnEISck7t+q5reu1r/ADPgc7oYrGr6vP8AdxgrNLlk6XNoknFpzdRxTb+ze2yd/wD/0Ov8K+FtpudOtr/Odpkk8r644z9e9FddBI2iRWVpBZ+c1wGy2/bsxj2Oev6UV+R/2pi5+/CWj9Neh49XBZDQl9XxFNucN0nUtG/vJaPXR7/8MfIvhzTE1A3F/czFBCVwu3O/Oe+eOn6169oGlvpCXV5cXIla4C4XZjZjPvz1/SoPCyf2pOt9MqqAPlTOcfjStrkc622pTWAITIWMS+uO+329K+vz6dbGTdNKyW60+S+9bn28HgMgw6xU6nNOV3GVpK/SU2k3tGaSj893p//R0YrmfQrmC6ltftb32Qqb9nl7cd8HOd3t0rV0Er4ZtbOVrH7Q9xuwN+3GMex9a5fwlaQxRvqEy+YUI+Tpn8a9Y0fRm8OWt5Kbv7S1yFP+r27du73OfvV+OYzD08PLkere+6v/AJWT+Z8280xuaXxNP3IwTcX7svZ31bs0nP2kotW+xfslfl/E9/pvgDwvf395dSS28Kq0rRxfMxztVQM9SzAckDnkgc0V5/8AtEeJr3SPFkfhONxc2jeXNLujEZE4TIIbLFlCTAfw87s5+XBX6Hw9kFGvgo18TBzc9U1K2npb1PWyzwxy7G4eNXH4iVKfSnFOShF6x95S1ck1LfTms9Uz/9k=",
    pil: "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",
    size: [40, 30, 3],
    restart: true,
  },
  "cmyk_rst_24x16": {
    prog: "/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwAFAwQEBAMFBAQEBQUFBgcMCAcHBwcPCwsJDBEPEhIRDxERExYcFxMUGhURERghGBodHR8fHxMXIiQiHiQcHh8e/8IAFAgAEAAYBEMRAE0RAFkRAEsRAP/EABkAAAMBAQEAAAAAAAAAAAAAAAQGBwAFA//dAAQAA//aAA4EQwBNAFkASwAAAAHvS+cWUZgAwjAZv//Q9kKbWVJYOfmhgO3/xAAcEAACAgIDAAAAAAAAAAAAAAACAwQFAQYUFRb/2gAIAUMAAQUCTF6NRtfRyeV59H//0LG7KMdcQViXRsa/H//EABYQAAMAAAAAAAAAAAAAAAAAAAACA//aAAgBTQABBQKCEEIIf//QghBCCH//xAAaEAACAwEBAAAAAAAAAAAAAAAAAwECIRIT/9oACAFZAAEFAm2PTVWP/9BsHGqg/8QAFBABAAAAAAAAAAAAAAAAAAAAEP/aAAgBSwABBQJ//9B//8QAJRAAAAUEAAYDAAAAAAAAAAAAAQIDBBEAEhNhFCEiMTJCgpGh/9oACAFDAAY/AnSx3WYy9vpFsTvdAYS8UZ98cdv3Pl+U1AGmcy93vbERrdf/0EHq7O8VJsJkiO2qI7WRyCYeRZinJQd5zLxPRbETvdf/xAAUEAEAAAAAAAAAAAAAAAAAAAAQ/9oACAFNAAY/An//0H//xAAUEAEAAAAAAAAAAAAAAAAAAAAQ/9oACAFZAAY/An//0H//xAAUEAEAAAAAAAAAAAAAAAAAAAAQ/9oACAFLAAY/An//0H//xAAgEAABBAEEAwAAAAAAAAAAAAABABEhMUFRYXGxwdHh/9oACAFDAAE/ISt2YdoP6JhZoD/YcEA1y3kh0//QiU3hMptYwisD2abdjqrNiuwE/8QAFRABAQAAAAAAAAAAAAAAAAAAADH/2gAIAU0AAT8hmmm//9Caab//xAAXEAEBAQEAAAAAAAAAAAAAAAABACEx/9oACAFZAAE/IUJ4SN//0Hl7lL//xAAUEAEAAAAAAAAAAAAAAAAAAAAQ/9oACAFLAAE/IX//0H//2gAOBEMATQBZAEsAAAAQGR//0Luf/8QAHhAAAgEEAwEAAAAAAAAAAAAAAREhADFBUWFxgaH/2gAIAUMAAT8QH7KvK3cdVs4FDKBta5Xx+zhA4B6ntdUua//QRMATIinlqWpmYCwxPgYqUKPCIKVtq1f/xAAVEAEBAAAAAAAAAAAAAAAAAAAAUf/aAAgBTQABPxCBAgf/0IECB//EABYQAQEBAAAAAAAAAAAAAAAAAAEAIf/aAAgBWQABPxBx2Q2lDb//0FLMwZwv/8QAFBABAAAAAAAAAAAAAAAAAAAAEP/aAAgBSwABPxB//9B//9k=",
    base: "/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwAFAwQEBAMFBAQEBQUFBgcMCAcHBwcPCwsJDBEPEhIRDxERExYcFxMUGhURERghGBodHR8fHxMXIiQiHiQcHh8e/8AAFAgAEAAYBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/dAAQAA//aAA4EQwBNAFkASwAAPwDvNG8KP8DNI8V6xf8Aisaxc68ludn2PyPs/lebxnzG3Z832xt754+X9Bsfu8V846rcspPNfZdZ17qmu/A3xJDdS2w8VXfjhSFTebT+zhbY74k83f8Aaf8AYx5ffPHoGg2P3eKwW1AiXbmishfFS/s+6D4Uii8I/wBuXWvC4C/6b9n8nyvK5/1b7s+b7Yx716BoNj93itjS7lmI5or/0LvxG+Nlz4ZvNA8a654N+3SakJks7Eah5fk7PLLHf5R3Z3r/AAjpXgug2P3eK+btWgYk19l14n8O7qy+GGi2fi3WdHbUprqRvItzN5W/bgn5trf3h2r0DQbH7vFc+9ixm3YNFeoax4ah/Z98P+JrSPxb/bl1rnkGR/sf2fy/K8zAx5j5z5h9OlegaDY/d4rb0qBlIor/2Q==",
    pil: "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",
    size: [24, 16, 4],
    restart: true,
  },
};

const bytesOf = (b64: string): Uint8Array => Uint8Array.from(Buffer.from(b64, "base64"));

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function maxDiff(a: Uint8Array, b: Uint8Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

/** Whether `f` throws an Error whose message starts with `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.startsWith(text);
  }
}

/** The scans of a JPEG: each start-of-scan header's spectral band and bit positions, read from the marker sequence. */
function scansOf(b: Uint8Array): { ss: number; se: number; ah: number; al: number }[] {
  const out: { ss: number; se: number; ah: number; al: number }[] = [];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) break;
    const m = b[p + 1];
    if (m === 0xd9) break;
    if (m === 0xff || m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      p += m === 0xff ? 1 : 2;
      continue;
    }
    const len = (b[p + 2] << 8) | b[p + 3];
    const seg = p + 4;
    if (m === 0xda) {
      const ns = b[seg];
      out.push({ ss: b[seg + 1 + 2 * ns], se: b[seg + 2 + 2 * ns], ah: b[seg + 3 + 2 * ns] >> 4, al: b[seg + 3 + 2 * ns] & 15 });
      // skip the entropy-coded data up to the next marker that is not a stuffed byte or a restart
      p = p + 2 + len;
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
      continue;
    }
    p += 2 + len;
  }
  return out;
}

const sofOnly = (marker: number): Uint8Array =>
  Uint8Array.from([0xff, 0xd8, 0xff, marker, 0x00, 0x0b, 0x08, 0x00, 0x08, 0x00, 0x08, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]);

for (const [name, fx] of Object.entries(FIXTURES)) {
  const [w, h, n] = fx.size;
  const prog = bytesOf(fx.prog);
  const base = bytesOf(fx.base);
  const p = decodeJpegSamples(prog);
  const b = decodeJpegSamples(base);
  check(p.width === w && p.height === h && p.comps === n, `${name}: the progressive file reads as ${w} by ${h} with ${n} component${n === 1 ? "" : "s"}`);
  check(same(p.samples, b.samples), `${name}: its samples are exactly those of the baseline twin`);
  const scans = scansOf(prog);
  check(scans.some((s) => s.ss === 0 && s.ah > 0) && scans.some((s) => s.ss > 0 && s.ah > 0), `${name}: the file has DC and AC refinement scans (${scans.length} scans in all)`);
  check(scans.some((s) => s.ss > 0 && s.ah === 0) && scans.some((s) => s.ss === 0 && s.ah === 0), `${name}: the file has first DC and first AC scans`);
  if (fx.restart) {
    check(prog.includes(0xff) && Array.from(prog).some((v, i) => v === 0xdd && prog[i - 1] === 0xff), `${name}: the file carries a restart interval`);
  }
  if (fx.pil) {
    const d = maxDiff(p.samples, bytesOf(fx.pil));
    check(d <= 2, `${name}: its samples are within 2 of Pillow's decode of the same pixels (largest difference ${d})`);
  }
  if (n === 3) {
    const rgb = decodeJpeg(prog);
    const rgbBase = decodeJpeg(base);
    check(rgb.width === w && rgb.height === h && same(rgb.rgb, rgbBase.rgb), `${name}: decodeJpeg gives the baseline twin's RGB pixels for the progressive file`);
  }
}

// Chroma halved across (4:2:2) is upsampled as libjpeg's fancy upsampling does (4:2:0 is the rgb420 fixture above): a
// 24 by 16 picture of red and blue squares, so every chroma sample has an edge near it, written by Pillow 12.3 at quality
// 90 with subsampling 1, and Pillow's own decode of it (libjpeg-turbo). Repeating the chroma samples instead put this
// file 55 levels from Pillow's decode, and the 4:2:0 fixture 80.
{
  const d = decodeJpegSamples(bytesOf("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABgDASEAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD57+1/8JN/ouz7Ns/e787844xjj1o+1/Yv+JPs37v3XnZx9/vt9t3r2r9N/sX6v/xiHtL/AFX/AGv2lvitp7Pkv7vxfFzPb4dT9Y/t76z/AMZr7K31z/Y/ZX+Dm19pz2963J8HJHf4tNT/AJFb/p68/wD4Bt2/nnrRR/qV/wARD/4yf6x7D2/2OXn5eT938XNC9+S/wq17a2uz/Xz/AIhl/wAYn9W+sfV/+XnP7Pm9p+9+Dlna3Py/E72vpeyPtf8Awk3+i7Ps2z97vzvzjjGOPWj7X9i/4k+zfu/dednH3++323evaj+xfq//ABiHtL/Vf9r9pb4raez5L+78Xxcz2+HUP7e+s/8AGa+yt9c/2P2V/g5tfac9vetyfByR3+LTU/5Fb/p68/8A4Bt2/nnrRR/qV/xEP/jJ/rHsPb/Y5efl5P3fxc0L35L/AAq17a2uz/Xz/iGX/GJ/VvrH1f8A5ec/s+b2n734OWdrc/L8Tva+l7L/2Q=="));
  const want = bytesOf("3CIj4SQo4h4qzSRFozR5XCaVKzLIEzniETvdQy+quClV6x0n5iEozidBnDRzVyeLKzS/Fj7cDzzfOi6qty9d5x8p5Rsp6h0u8Rcy7xow5BwmzCc4nTdfWCh8LDHAHDzlFD/cQC6mty1g5hwq5RwkziE9pTZ6VyKOKzDCGjvgEz7bQjCotyxW5R4j4h0k5iMp6Roq6Bwn5SIe0yw9pTRyYCeSLS/CGTvjEzziPSysuDFc5h0l6hoo0iBCpjx+UymNKjfBEj3XETvNRDChuCpY7B8u6Rwr6Bsq5R035x0z5h4oyihAijRzTDOZIjTEDznZDzrURDGluihZ7R4u7B8uziE/ni1rWiaILDXADzvcCzzhQDW1sydW6SAq5SEv4h8wFD3NFDzSEj3aMDLDbyaPridp2CZA6iEr6iAwtileQDOpDTzUDjvWLDnFXCyZnzR8ziVE6x8o7x4juiVPRzOuEDraFTrTGDzSET/aEj7dFDjkJy7HVSaQmTNyzStC4R4i5h4gvixZQCqmEz3fD0DaKDrAUx+EpjF10CNB5x0t6R81tyllQDCqDjvWET7ZEj/aCUPSDEDUFD7eLjPNXCSjojKIzSlE3xwg5BwmuyteQS6iFT3aEz/eLDjIVCSIpDh2zStA4R4k5R0nuCpcQy6tFTzhFz3gFDfbHTjhGTbcGDzaLTa/ViaJnzNvzik65yEi6B8nuCpcQDKtEDvfEjraLTLCXCeRpDJ4zidF5Bwn6x4jvyxYQyunEzvbFD/bED3W3CIj4SQo4h4qzSRFozR5XCaVKzLIEzniETvdQy+quClV6x0n5iEozidBnDRzVyeLKzS/Fj7cDzzfOi6qty9d5x8p5Rsp6h0u8Rcy7xow5BwmzCc4nTdfWCh8LDHAHDzlFD/cQC6mty1g5hwq5RwkziE9pTZ6VyKOKzDCGjvgEz7bQjCotyxW5R4j4h0k5iMp6Roq6Bwn5SIe0yw9pTRyYCeSLS/CGTvjEzziPSysuDFc5h0l6hoo0iBCpjx+UymNKjfBEj3XETvNRDChuCpY7B8u6Rwr6Bsq5R035x0z5h4oyihAijRzTDOZIjTEDznZDzrURDGluihZ7R4u7B8uziE/ni1rWiaILDXADzvcCzzhQDW1sydW6SAq5SEv4h8wFD3NFDzSEj3aMDLDbyaPridp2CZA6iEr6iAwtileQDOpDTzUDjvWLDnFXCyZnzR8ziVE6x8o7x4juiVPRzOuEDraFTrTGDzSET/aEj7dFDjkJy7HVSaQmTNyzStC4R4i5h4gvixZQCqmEz3fD0DaKDrAUx+EpjF10CNB5x0t6R81tyllQDCqDjvWET7ZEj/aCUPSDEDUFD7eLjPNXCSjojKIzSlE3xwg5BwmuyteQS6iFT3aEz/eLDjIVCSIpDh2zStA4R4k5R0nuCpcQy6tFTzhFz3gFDfbHTjhGTbcGDzaLTa/ViaJnzNvzik65yEi6B8nuCpcQDKtEDvfEjraLTLCXCeRpDJ4zidF5Bwn6x4jvyxYQyunEzvbFD/bED3W");
  check(d.width === 24 && d.height === 16 && d.comps === 3, "a 4:2:2 JPEG reads as 24 by 16 with three components");
  const diff = maxDiff(d.samples, want);
  check(diff <= 2, `a 4:2:2 JPEG's samples are within 2 of Pillow's decode, its chroma upsampled as libjpeg's fancy upsampling does (largest difference ${diff})`);
}

// Files the decoder refuses: arithmetic-coded and lossless frames say so, and a scan with a band it can't use is refused.
check(throwsWith(() => decodeJpegSamples(sofOnly(0xc9)), "only baseline and progressive JPEGs are read"), "an arithmetic-coded (SOF9) JPEG is refused with its message");
check(throwsWith(() => decodeJpegSamples(sofOnly(0xc3)), "only baseline and progressive JPEGs are read"), "a lossless (SOF3) JPEG is refused with its message");
const badBand = Uint8Array.from([0xff, 0xd8, 0xff, 0xc2, 0x00, 0x0b, 0x08, 0x00, 0x08, 0x00, 0x08, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x05, 0x00, 0xff, 0xd9]);
check(throwsWith(() => decodeJpegSamples(badBand), "a progressive JPEG scan has a spectral band"), "a progressive scan whose DC band runs past 0 is refused");

// A progressive file cut off in its scan data reads with the rest left at zero, or is refused: it does not crash or hang.
const cut = bytesOf(FIXTURES["rgb420_rst_40x30"].prog).subarray(0, 900);
let cutOk = true;
try {
  decodeJpegSamples(cut);
} catch (e) {
  cutOk = e instanceof Error;
}
check(cutOk, "a progressive JPEG cut off in its scans reads or is refused with a message");

console.log(failures === 0 ? "all JPEG checks passed" : `${failures} JPEG check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
